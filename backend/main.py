from __future__ import annotations

import csv
import base64
import http.client
import hashlib
import hmac
import ipaddress
import io
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import sqlite3
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlparse

import pymupdf
import pytesseract
import numpy as np
from fastapi import FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from openpyxl import load_workbook
from PIL import Image, ImageOps
from pydantic import BaseModel, Field, field_validator

try:
    from rapidocr import RapidOCR
except Exception:
    RapidOCR = None


ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.environ.get("TRUSTCHAIN_DATA_DIR", ROOT / "data")).resolve()
UPLOAD_DIR = DATA_DIR / "uploads"
DB_PATH = DATA_DIR / "trustchain.sqlite3"
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
ALLOWED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".csv", ".xlsx", ".json", ".txt"}
LOCK = threading.RLock()
POLICY_VERSION = "FY26 v3"
SESSION_COOKIE = "trustchain_session"
SESSION_TTL_SECONDS = 12 * 60 * 60
PASSWORD_HASH_ITERATIONS = 310_000
DEMO_EMAIL = os.environ.get("TRUSTCHAIN_DEMO_EMAIL", "nisha.rao@northstar.local").strip().lower()
DEMO_PASSWORD = os.environ.get("TRUSTCHAIN_DEMO_PASSWORD", "TrustChain!2026")
DEMO_NAME = os.environ.get("TRUSTCHAIN_DEMO_NAME", "Nisha Rao").strip() or "Nisha Rao"
DEMO_ROLE = "Workspace Administrator"
DEFAULT_WORKSPACE_ID = "WS-NORTHSTAR"
WORKSPACE_NAME = "Northstar Labs"
WORKFLOW_ROLES = {"Submitter", "Reviewer", "Approver", "Policy Administrator", "Auditor", "Workspace Administrator"}
WEBHOOK_EVENT_TYPES = {"case.created", "decision.completed", "review.recorded", "outcome.approved", "case.closed", "case.reopened", "policy.published"}
WEBHOOK_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="trustchain-webhook")
OCR_LOCK = threading.Lock()
RAPIDOCR_ENGINE: Any = None
COOKIE_SECURE = os.environ.get("TRUSTCHAIN_COOKIE_SECURE", "false").casefold() in {"1", "true", "yes"}

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="TrustChain AI Decision Engine",
    description="Evidence-led reimbursement decisions, provenance, policy evaluation, confidence diagnostics, and audit feedback.",
    version="2.2.0",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["*"],
)


class CaseCreate(BaseModel):
    employee: str = Field(min_length=2, max_length=120)
    department: str = Field(default="Operations", max_length=120)
    category: str = Field(default="Other", max_length=80)
    claimed: float = Field(gt=0, le=10_000_000)
    invoiceAmount: float | None = Field(default=None, ge=0, le=10_000_000)
    invoiceNo: str = Field(default="", max_length=120)
    vendor: str = Field(default="", max_length=160)
    transactionDate: date = Field(default_factory=date.today)
    duplicateFlag: bool = False
    submit: bool = True
    supportingFiles: list[str] = Field(default_factory=list, max_length=8)

    @field_validator("employee", "department", "category", "invoiceNo", "vendor")
    @classmethod
    def trim_fields(cls, value: str) -> str:
        return value.strip()


class ReviewCreate(BaseModel):
    outcome: Literal["APPROVE", "REJECT"]
    recommendation_correct: bool
    error_attribution: Literal[
        "Evidence extraction", "Conflict detection", "Policy evaluation", "Confidence calibration", "Decision orchestration"
    ] | None = None
    notes: str = Field(default="", max_length=2000)
    reviewer: str = Field(default=DEMO_NAME, max_length=120)

    @field_validator("notes", "reviewer")
    @classmethod
    def trim_optional(cls, value: str) -> str:
        return value.strip()


class PolicyUpdate(BaseModel):
    max_amount: float = Field(gt=0, le=10_000_000)
    effective_from: date = Field(default_factory=date.today)
    note: str = Field(default="", max_length=400)


class UserCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=3, max_length=320)
    role: str
    password: str = Field(min_length=12, max_length=256)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        email = value.strip().casefold()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise ValueError("Enter a valid email address.")
        return email


class UserUpdate(BaseModel):
    role: str | None = None
    active: bool | None = None


class IntegrationTokenCreate(BaseModel):
    name: str = Field(min_length=3, max_length=80)


class WebhookCreate(BaseModel):
    name: str = Field(min_length=3, max_length=80)
    url: str = Field(min_length=12, max_length=2048)
    events: list[str] = Field(min_length=1, max_length=len(WEBHOOK_EVENT_TYPES))

    @field_validator("events")
    @classmethod
    def validate_events(cls, value: list[str]) -> list[str]:
        unique = sorted(set(value))
        if not unique or set(unique) - WEBHOOK_EVENT_TYPES:
            raise ValueError(f"Choose from: {', '.join(sorted(WEBHOOK_EVENT_TYPES))}.")
        return unique


class EvidenceCorrection(BaseModel):
    value: str = Field(min_length=1, max_length=1000)
    reason: str = Field(min_length=5, max_length=1000)


class CaseAssignment(BaseModel):
    assigned_to: str | None = None
    due_at: datetime | None = None
    priority: Literal["LOW", "NORMAL", "HIGH", "URGENT"] = "NORMAL"


class StatusChange(BaseModel):
    reason: str = Field(min_length=5, max_length=1000)


class ApprovalAction(BaseModel):
    action: Literal["APPROVE", "REJECT"]
    reason: str = Field(min_length=5, max_length=1000)


class PolicyDraft(BaseModel):
    max_amount: float = Field(gt=0, le=10_000_000)
    effective_from: date = Field(default_factory=date.today)
    requires_invoice: bool = True
    note: str = Field(min_length=5, max_length=1000)


class IntegrationCase(BaseModel):
    external_id: str = Field(min_length=1, max_length=160)
    employee: str = Field(min_length=2, max_length=120)
    department: str = Field(default="Operations", max_length=120)
    category: str = Field(default="Other", max_length=80)
    claimed: float = Field(gt=0, le=10_000_000)
    invoiceAmount: float | None = Field(default=None, ge=0, le=10_000_000)
    invoiceNo: str = Field(default="", max_length=120)
    vendor: str = Field(default="", max_length=160)
    transactionDate: date = Field(default_factory=date.today)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=8, max_length=256)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        email = value.strip().casefold()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise ValueError("Enter a valid email address.")
        return email


class WorkspaceCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        name = value.strip()
        if len(name) < 2:
            raise ValueError("Workspace name must contain at least 2 characters.")
        return name


class WorkspaceMemberCreate(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    role: str

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        email = value.strip().casefold()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise ValueError("Enter a valid account email address.")
        return email


class ManagedConnection(sqlite3.Connection):
    def __exit__(self, exc_type, exc, traceback):
        try:
            return super().__exit__(exc_type, exc, traceback)
        finally:
            self.close()


def connect() -> sqlite3.Connection:
    db = sqlite3.connect(DB_PATH, timeout=30, factory=ManagedConnection)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def password_digest(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), PASSWORD_HASH_ITERATIONS).hex()


def public_user(row: sqlite3.Row) -> dict[str, str]:
    name = row["display_name"]
    initials = "".join(part[0].upper() for part in name.split()[:2] if part)
    keys = set(row.keys())
    return {"id": row["id"], "name": name, "email": row["email"],
            "role": row["workspace_role"] if "workspace_role" in keys else row["role"],
            "workspace": row["workspace_name"] if "workspace_name" in keys else WORKSPACE_NAME,
            "workspaceId": row["active_workspace_id"] if "active_workspace_id" in keys else row["workspace_id"],
            "initials": initials or "NR",
            "department": row["workspace_department"] if "workspace_department" in keys else row["department"]}


def actor_name(request: Request) -> str:
    return str(request.state.user["name"])


def require_roles(request: Request, *roles: str) -> None:
    role = str(request.state.user.get("role", ""))
    if role == "Workspace Administrator":
        return
    if role not in roles:
        raise HTTPException(403, f"The {role or 'current'} role cannot perform this action.")


def submitter_case_scope(request: Request, alias: str = "") -> tuple[str, list[str]]:
    prefix = f"{alias}." if alias else ""
    user = request.state.user
    return f"({prefix}created_by IN (?,?) OR {prefix}assigned_to=?)", [user["id"], user["name"], user["id"]]


def ensure_case_access(request: Request, case_id: str, *, write: bool = False) -> sqlite3.Row:
    user = request.state.user
    with connect() as db:
        row = db.execute("SELECT id,created_by,assigned_to FROM cases WHERE id=? AND workspace_id=?", (case_id, user["workspaceId"])).fetchone()
    if row is None:
        raise HTTPException(404, "Case not found.")
    if user.get("role") == "Submitter":
        is_owner = row["created_by"] in {user["id"], user["name"]}
        is_assigned = row["assigned_to"] == user["id"]
        if not is_owner and (write or not is_assigned):
            raise HTTPException(404, "Case not found.")
    return row


def feedback_partition(case_id: str) -> str:
    digest = hashlib.sha256(f"trustchain-outcome-split-v1|{case_id}".encode("utf-8")).digest()
    return "holdout" if int.from_bytes(digest[:8], "big") % 5 == 0 else "calibration"


def calibration_feedback_sample(feedback_rows: list[Any], current_case_id: str, limit: int = 100) -> list[Any]:
    selected = []
    seen_cases: set[str] = set()
    for row in feedback_rows:
        case_id = str(row["case_id"])
        if case_id == current_case_id or case_id in seen_cases or feedback_partition(case_id) != "calibration":
            continue
        seen_cases.add(case_id)
        selected.append(row)
        if len(selected) >= limit:
            break
    return selected


def selective_risk_coverage(feedback_rows: list[Any]) -> list[dict[str, Any]]:
    curve = []
    for threshold in (50, 60, 70, 80, 90):
        selected = [row for row in feedback_rows if row["engine_decision"] in {"APPROVE", "REJECT"} and int(row["confidence_before"]) >= threshold]
        errors = sum(not bool(row["recommendation_correct"]) for row in selected)
        curve.append({
            "minimumConfidence": threshold,
            "holdoutCaseCount": len(feedback_rows),
            "autoDecisionCount": len(selected),
            "errorCount": errors,
            "coverage": round(len(selected) / len(feedback_rows) * 100, 1) if feedback_rows else None,
            "selectiveRisk": round(errors / len(selected) * 100, 1) if selected else None,
        })
    return curve


def session_user(token: str | None) -> tuple[dict[str, str], str] | None:
    if not token:
        return None
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    with connect() as db:
        row = db.execute(
            """SELECT users.*,sessions.expires_at,workspaces.name AS workspace_name,
                      memberships.workspace_id AS active_workspace_id,memberships.role AS workspace_role,
                      memberships.department AS workspace_department,memberships.active AS membership_active
               FROM sessions JOIN users ON users.id=sessions.user_id
               JOIN workspace_memberships memberships ON memberships.user_id=users.id
                 AND memberships.workspace_id=COALESCE(sessions.workspace_id,users.workspace_id)
               JOIN workspaces ON workspaces.id=memberships.workspace_id AND workspaces.active=1
               WHERE sessions.token_hash=?""",
            (token_hash,),
        ).fetchone()
        if row is None or not row["active"] or not row["membership_active"]:
            return None
        if datetime.fromisoformat(row["expires_at"]) <= datetime.now(timezone.utc):
            db.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash,))
            db.commit()
            return None
        return public_user(row), row["expires_at"]


def integration_user(token: str | None) -> dict[str, str] | None:
    if not token:
        return None
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    with connect() as db:
        row = db.execute("SELECT t.id,t.name,t.workspace_id,u.id AS creator_id,w.name AS workspace_name FROM api_tokens t JOIN users u ON u.id=t.created_by JOIN workspaces w ON w.id=t.workspace_id AND w.active=1 WHERE t.token_hash=? AND t.revoked_at IS NULL AND u.active=1", (token_hash,)).fetchone()
        if row is None:
            return None
        db.execute("UPDATE api_tokens SET last_used_at=? WHERE id=?", (now_iso(), row["id"]))
        db.commit()
        return {"id": f"API-{row['id']}", "name": f"Integration: {row['name']}", "email": "", "role": "Submitter", "workspace": row["workspace_name"], "workspaceId": row["workspace_id"], "initials": "IN", "department": "Integration"}


@app.middleware("http")
async def require_local_session(request: Request, call_next):
    path = request.url.path
    public_paths = {"/api/health", "/api/auth/login", "/api/auth/session", "/api/auth/logout"}
    if path.startswith("/api/") and path not in public_paths and request.method != "OPTIONS":
        session = session_user(request.cookies.get(SESSION_COOKIE))
        if session is None:
            authorization = request.headers.get("authorization", "")
            token_user = integration_user(authorization[7:].strip()) if authorization.casefold().startswith("bearer ") else None
            if token_user:
                request.state.user = token_user
                return await call_next(request)
            return JSONResponse(status_code=401, content={"detail": "Your session is missing or expired. Please sign in."}, headers={"Cache-Control": "no-store"})
        request.state.user = session[0]
    return await call_next(request)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def audit_signing_key():
    try:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    except ImportError as exc:
        raise HTTPException(503, "Audit export signing is unavailable until API dependencies are updated. Restart with npm run dev.") from exc
    key_dir = DATA_DIR / "keys"
    key_dir.mkdir(parents=True, exist_ok=True)
    private_path = key_dir / "audit-ed25519-private.pem"
    if private_path.exists():
        private_key = serialization.load_pem_private_key(private_path.read_bytes(), password=None)
        if not isinstance(private_key, Ed25519PrivateKey):
            raise HTTPException(500, "The local audit signing key has an unsupported format.")
    else:
        private_key = Ed25519PrivateKey.generate()
        private_path.write_bytes(private_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        try:
            os.chmod(private_path, 0o600)
        except OSError:
            pass
    public_raw = private_key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    key_id = hashlib.sha256(public_raw).hexdigest()[:24]
    return private_key, public_raw, key_id


def sign_audit_bundle(bundle: dict[str, Any]) -> dict[str, Any]:
    private_key, public_raw, key_id = audit_signing_key()
    signature = private_key.sign(canonical(bundle).encode("utf-8"))
    return {"algorithm": "Ed25519", "keyId": key_id, "publicKey": base64.b64encode(public_raw).decode("ascii"), "value": base64.b64encode(signature).decode("ascii")}


def validate_audit_signature(bundle: dict[str, Any]) -> bool | None:
    signature = bundle.get("signature")
    if signature is None:
        return None
    if not isinstance(signature, dict) or signature.get("algorithm") != "Ed25519":
        return False
    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
        public_raw = base64.b64decode(signature["publicKey"], validate=True)
        value = base64.b64decode(signature["value"], validate=True)
        _, trusted_public, trusted_id = audit_signing_key()
        if public_raw != trusted_public or signature.get("keyId") != trusted_id:
            return False
        unsigned = {key: value for key, value in bundle.items() if key != "signature"}
        Ed25519PublicKey.from_public_bytes(public_raw).verify(value, canonical(unsigned).encode("utf-8"))
        return True
    except Exception:
        return False


def webhook_type_for_audit(event_name: str) -> str | None:
    return {
        "Case created": "case.created",
        "Integration case ingested": "case.created",
        "Decision analysis completed": "decision.completed",
        "Human decision recorded": "review.recorded",
        "Outcome approved": "outcome.approved",
        "Reviewer override approved": "outcome.approved",
        "Case closed": "case.closed",
        "Case reopened": "case.reopened",
        "Policy version approved": "policy.published",
    }.get(event_name)


def queue_webhook_delivery(workspace_id: str, audit_event: dict[str, Any]) -> None:
    event_type = webhook_type_for_audit(str(audit_event.get("event", "")))
    if event_type is None:
        return
    payload = {"id": f"evt-{workspace_id}-{audit_event['sequence']}", "type": event_type,
               "occurred_at": audit_event["occurred_at"], "workspace_id": workspace_id,
               "data": {"case_id": audit_event["case_id"], "actor": audit_event["actor"], "detail": audit_event["detail"]}}
    try:
        queued: list[str] = []
        with LOCK, connect() as db:
            hooks = db.execute("SELECT id,events_json FROM webhooks WHERE workspace_id=? AND active=1", (workspace_id,)).fetchall()
            for hook in hooks:
                if event_type not in json.loads(hook["events_json"]):
                    continue
                delivery_id = f"WHD-{uuid.uuid4().hex[:14].upper()}"
                cursor = db.execute("INSERT OR IGNORE INTO webhook_deliveries(id,webhook_id,workspace_id,event_sequence,event_type,payload_json,status,attempts,created_at,updated_at) VALUES(?,?,?,?,?,?,'QUEUED',0,?,?)",
                                    (delivery_id, hook["id"], workspace_id, audit_event["sequence"], event_type, canonical(payload), now_iso(), now_iso()))
                if cursor.rowcount:
                    queued.append(delivery_id)
            db.commit()
        for delivery_id in queued:
            WEBHOOK_POOL.submit(deliver_webhook, delivery_id)
    except Exception:
        return


class PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, hostname: str, address: str, port: int, timeout: float):
        super().__init__(hostname, port=port, timeout=timeout, context=ssl.create_default_context())
        self.pinned_address = address

    def connect(self):
        sock = socket.create_connection((self.pinned_address, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def resolve_public_webhook(url: str) -> tuple[Any, str]:
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise ValueError("Webhook destinations must be HTTPS URLs without credentials or fragments.")
    addresses = socket.getaddrinfo(parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM)
    public_addresses = []
    for item in addresses:
        address = ipaddress.ip_address(item[4][0])
        if not address.is_global:
            raise ValueError("Webhook destinations cannot resolve to private or reserved network addresses.")
        public_addresses.append(str(address))
    if not public_addresses:
        raise ValueError("The webhook destination did not resolve to a public address.")
    return parsed, public_addresses[0]


def deliver_webhook(delivery_id: str) -> None:
    with LOCK, connect() as db:
        row = db.execute("SELECT d.*,w.url,w.signing_secret,w.active FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id WHERE d.id=?", (delivery_id,)).fetchone()
        if row is None or row["status"] != "QUEUED" or not row["active"]:
            if row:
                if not row["active"]:
                    db.execute("UPDATE webhook_deliveries SET status='CANCELLED',updated_at=? WHERE id=?", (now_iso(), delivery_id)); db.commit()
            return
        attempts = int(row["attempts"]) + 1
        db.execute("UPDATE webhook_deliveries SET status='SENDING',attempts=?,updated_at=? WHERE id=?", (attempts, now_iso(), delivery_id)); db.commit()
    response_code = None
    error = ""
    connection = None
    try:
        parsed, address = resolve_public_webhook(row["url"])
        body = row["payload_json"].encode("utf-8")
        signature = hmac.new(row["signing_secret"].encode("utf-8"), body, hashlib.sha256).hexdigest()
        connection = PinnedHTTPSConnection(parsed.hostname, address, parsed.port or 443, timeout=5.0)
        target = parsed.path or "/"
        if parsed.query:
            target += "?" + parsed.query
        host_header = parsed.hostname if parsed.port in (None, 443) else f"{parsed.hostname}:{parsed.port}"
        connection.request("POST", target, body=body, headers={"Host": host_header, "Content-Type": "application/json", "X-TrustChain-Signature": f"sha256={signature}", "X-TrustChain-Event": row["event_type"], "X-TrustChain-Delivery": delivery_id, "User-Agent": "TrustChain-AI/2.0"})
        response = connection.getresponse()
        response_code = response.status
        response.read(2048)
        if response_code < 200 or response_code >= 300:
            error = f"Webhook endpoint returned HTTP {response_code}."
    except Exception as exc:
        error = f"{type(exc).__name__}: {str(exc)[:240]}"
    finally:
        if connection:
            connection.close()
    status = "DELIVERED" if response_code is not None and 200 <= response_code < 300 and not error else "FAILED"
    with LOCK, connect() as db:
        db.execute("UPDATE webhook_deliveries SET status=?,response_code=?,error=?,updated_at=? WHERE id=?", (status, response_code, error, now_iso(), delivery_id))
        db.commit()
    append_audit("SYSTEM", "Outbound webhook delivery completed" if status == "DELIVERED" else "Outbound webhook delivery failed",
                 f"{row['event_type']} · delivery {delivery_id} · status {status} · HTTP {response_code or 'unavailable'}{(': ' + error) if error else ''}.",
                 "Webhook dispatcher", row["workspace_id"])


def money(value: float | None) -> str:
    if value is None:
        return "unavailable"
    return f"₹{value:,.2f}".removesuffix(".00")


def normalize(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (value or "").casefold())


def init_db() -> None:
    with LOCK, connect() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS policies (
              id TEXT PRIMARY KEY, policy_key TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
              version INTEGER NOT NULL, max_amount REAL NOT NULL, requires_invoice INTEGER NOT NULL DEFAULT 1,
              effective_from TEXT NOT NULL, effective_to TEXT, approval_status TEXT NOT NULL DEFAULT 'APPROVED',
              note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, workspace_id TEXT NOT NULL DEFAULT 'WS-NORTHSTAR',
              authored_by TEXT NOT NULL DEFAULT '', approved_by TEXT NOT NULL DEFAULT '', tested_at TEXT
            );
            CREATE INDEX IF NOT EXISTS policies_active_idx ON policies(category, effective_from, effective_to);
            CREATE TABLE IF NOT EXISTS cases (
              id TEXT PRIMARY KEY, employee TEXT NOT NULL, initials TEXT NOT NULL, department TEXT NOT NULL,
              category TEXT NOT NULL, transaction_date TEXT NOT NULL, submitted_at TEXT NOT NULL,
              claimed REAL NOT NULL, declared_invoice_amount REAL, invoice_amount REAL,
              invoice_no TEXT NOT NULL DEFAULT '', vendor TEXT NOT NULL DEFAULT '',
              policy_id TEXT, policy_version INTEGER, policy_limit REAL NOT NULL,
              decision TEXT NOT NULL DEFAULT 'MANUAL REVIEW', confidence INTEGER NOT NULL DEFAULT 0,
              base_confidence INTEGER NOT NULL DEFAULT 0, calibration_adjustment INTEGER NOT NULL DEFAULT 0,
              duplicate_flag INTEGER NOT NULL DEFAULT 0, duplicate_found INTEGER NOT NULL DEFAULT 0,
              missing_invoice INTEGER NOT NULL DEFAULT 0, resolved INTEGER NOT NULL DEFAULT 0,
              final_outcome TEXT, recommendation_correct INTEGER, explanation TEXT NOT NULL DEFAULT '',
              is_archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
              workspace_id TEXT NOT NULL DEFAULT 'WS-NORTHSTAR', status TEXT NOT NULL DEFAULT 'SUBMITTED',
              assigned_to TEXT, due_at TEXT, priority TEXT NOT NULL DEFAULT 'NORMAL', created_by TEXT NOT NULL DEFAULT '',
              review_status TEXT NOT NULL DEFAULT 'NONE', reopened_reason TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS documents (
              id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
              filename TEXT NOT NULL, stored_name TEXT, mime_type TEXT NOT NULL, file_size INTEGER NOT NULL,
              sha256 TEXT NOT NULL, status TEXT NOT NULL, extraction_method TEXT NOT NULL DEFAULT '',
              extracted_text TEXT NOT NULL DEFAULT '', extracted_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS documents_case_idx ON documents(case_id, created_at);
            CREATE TABLE IF NOT EXISTS evidence (
              id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
              field TEXT NOT NULL, value TEXT NOT NULL, source_document_id TEXT,
              source_name TEXT NOT NULL, page_number INTEGER, source_quote TEXT NOT NULL DEFAULT '',
              extraction_method TEXT NOT NULL, confidence REAL NOT NULL, verification_status TEXT NOT NULL,
              created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS evidence_case_idx ON evidence(case_id);
            CREATE TABLE IF NOT EXISTS conflicts (
              id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
              type TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, explanation TEXT NOT NULL,
              evidence_ids TEXT NOT NULL, source_refs TEXT NOT NULL, detection_method TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'OPEN', created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS conflicts_case_idx ON conflicts(case_id);
            CREATE TABLE IF NOT EXISTS rule_results (
              id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
              rule_code TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL,
              policy_ref TEXT NOT NULL DEFAULT '', evidence_ids TEXT NOT NULL, evaluated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS decision_records (
              id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
              version INTEGER NOT NULL, decision TEXT NOT NULL, confidence INTEGER NOT NULL,
              trace_json TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS decision_case_idx ON decision_records(case_id, version);
            CREATE TABLE IF NOT EXISTS feedback (
              id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
              decision_record_id TEXT NOT NULL, engine_decision TEXT NOT NULL, confidence_before INTEGER NOT NULL,
              actual_outcome TEXT NOT NULL, recommendation_correct INTEGER NOT NULL,
              error_attribution TEXT, notes TEXT NOT NULL DEFAULT '', reviewer TEXT NOT NULL,
              created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS feedback_created_idx ON feedback(created_at);
            CREATE TABLE IF NOT EXISTS audit_events (
              sequence INTEGER PRIMARY KEY AUTOINCREMENT, case_id TEXT NOT NULL, event TEXT NOT NULL,
              actor TEXT NOT NULL, detail TEXT NOT NULL, occurred_at TEXT NOT NULL,
              previous_hash TEXT NOT NULL, event_hash TEXT NOT NULL, payload_json TEXT NOT NULL,
              workspace_id TEXT NOT NULL DEFAULT 'WS-NORTHSTAR'
            );
            CREATE TABLE IF NOT EXISTS users (
              id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
              role TEXT NOT NULL, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL,
              created_at TEXT NOT NULL, workspace_id TEXT NOT NULL DEFAULT 'WS-NORTHSTAR',
              department TEXT NOT NULL DEFAULT 'Finance', active INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS sessions (
              token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              created_at TEXT NOT NULL, expires_at TEXT NOT NULL, workspace_id TEXT
            );
            CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
            CREATE TABLE IF NOT EXISTS workspaces (
              id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS workspace_memberships (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
              role TEXT NOT NULL, department TEXT NOT NULL DEFAULT 'Finance', active INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL, PRIMARY KEY(user_id,workspace_id)
            );
            CREATE INDEX IF NOT EXISTS workspace_membership_lookup_idx ON workspace_memberships(workspace_id,active,user_id);
            CREATE TABLE IF NOT EXISTS evidence_corrections (
              id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
              evidence_id TEXT NOT NULL, original_value TEXT NOT NULL, corrected_value TEXT NOT NULL,
              reason TEXT NOT NULL, corrected_by TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS evidence_corrections_idx ON evidence_corrections(case_id,evidence_id,created_at);
            CREATE TABLE IF NOT EXISTS case_action_history (
              id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
              action TEXT NOT NULL, previous_value TEXT NOT NULL DEFAULT '', new_value TEXT NOT NULL DEFAULT '',
              reason TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS policy_simulations (
              id TEXT PRIMARY KEY, policy_id TEXT NOT NULL REFERENCES policies(id), workspace_id TEXT NOT NULL,
              created_by TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS case_integrations (
              workspace_id TEXT NOT NULL, external_id TEXT NOT NULL, case_id TEXT NOT NULL REFERENCES cases(id),
              created_at TEXT NOT NULL, PRIMARY KEY(workspace_id,external_id)
            );
            CREATE TABLE IF NOT EXISTS api_tokens (
              id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
              token_prefix TEXT NOT NULL, workspace_id TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id),
              created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT
            );
            CREATE TABLE IF NOT EXISTS webhooks (
              id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, signing_secret TEXT NOT NULL,
              events_json TEXT NOT NULL, workspace_id TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id),
              created_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS webhook_deliveries (
              id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL REFERENCES webhooks(id), workspace_id TEXT NOT NULL,
              event_sequence INTEGER NOT NULL, event_type TEXT NOT NULL, payload_json TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'QUEUED', attempts INTEGER NOT NULL DEFAULT 0,
              response_code INTEGER, error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
              UNIQUE(webhook_id,event_sequence)
            );
            CREATE INDEX IF NOT EXISTS webhook_delivery_idx ON webhook_deliveries(workspace_id,status,created_at);
            """
        )
        db.execute("INSERT OR IGNORE INTO workspaces(id,name,created_at) VALUES(?,?,?)", (DEFAULT_WORKSPACE_ID, WORKSPACE_NAME, now_iso()))
        migrations = {
            "users": {"workspace_id": "TEXT NOT NULL DEFAULT 'WS-NORTHSTAR'", "department": "TEXT NOT NULL DEFAULT 'Finance'", "active": "INTEGER NOT NULL DEFAULT 1"},
            "sessions": {"workspace_id": "TEXT"},
            "cases": {"workspace_id": "TEXT NOT NULL DEFAULT 'WS-NORTHSTAR'", "status": "TEXT NOT NULL DEFAULT 'SUBMITTED'", "assigned_to": "TEXT", "due_at": "TEXT", "priority": "TEXT NOT NULL DEFAULT 'NORMAL'", "created_by": "TEXT NOT NULL DEFAULT ''", "review_status": "TEXT NOT NULL DEFAULT 'NONE'", "reopened_reason": "TEXT NOT NULL DEFAULT ''"},
            "policies": {"workspace_id": "TEXT NOT NULL DEFAULT 'WS-NORTHSTAR'", "authored_by": "TEXT NOT NULL DEFAULT ''", "approved_by": "TEXT NOT NULL DEFAULT ''", "tested_at": "TEXT"},
            "feedback": {"approval_status": "TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'", "approved_by": "TEXT NOT NULL DEFAULT ''", "approval_note": "TEXT NOT NULL DEFAULT ''", "reviewer_id": "TEXT NOT NULL DEFAULT ''"},
            "audit_events": {"workspace_id": "TEXT NOT NULL DEFAULT 'WS-NORTHSTAR'"},
        }
        for table, columns in migrations.items():
            present = {row["name"] for row in db.execute(f"PRAGMA table_info({table})").fetchall()}
            for column, definition in columns.items():
                if column not in present:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
        db.execute("UPDATE users SET department='Finance' WHERE department IS NULL OR department=''")
        db.execute("UPDATE cases SET status=CASE WHEN resolved=1 THEN 'REVIEWED' WHEN decision='MANUAL REVIEW' THEN 'NEEDS_REVIEW' ELSE 'RECOMMENDED' END WHERE status='SUBMITTED'")
        user = db.execute("SELECT id FROM users WHERE email=?", (DEMO_EMAIL,)).fetchone()
        if user is None:
            salt = secrets.token_bytes(16).hex()
            db.execute("INSERT INTO users(id,email,display_name,role,password_salt,password_hash,created_at,workspace_id,department,active) VALUES(?,?,?,?,?,?,?,?,?,1)",
                       ("USR-LOCAL-ADMIN", DEMO_EMAIL, DEMO_NAME, DEMO_ROLE, salt, password_digest(DEMO_PASSWORD, salt), now_iso(), DEFAULT_WORKSPACE_ID, "Finance"))
        db.execute("INSERT OR IGNORE INTO workspaces(id,name,created_at) SELECT workspace_id,workspace_id,MIN(created_at) FROM users GROUP BY workspace_id")
        db.execute("INSERT OR IGNORE INTO workspace_memberships(user_id,workspace_id,role,department,active,created_at) SELECT id,workspace_id,role,department,active,created_at FROM users")
        seed_policies(db, DEFAULT_WORKSPACE_ID)
        if db.execute("SELECT COUNT(*) FROM cases WHERE is_archived=0").fetchone()[0] == 0:
            seed_cases(db)
        interrupted = db.execute("SELECT id FROM webhook_deliveries WHERE status IN ('QUEUED','SENDING')").fetchall()
        db.execute("UPDATE webhook_deliveries SET status='QUEUED',updated_at=? WHERE status='SENDING'", (now_iso(),))
        db.commit()
    for delivery in interrupted:
        WEBHOOK_POOL.submit(deliver_webhook, delivery["id"])


def seed_policies(db: sqlite3.Connection, workspace_id: str = DEFAULT_WORKSPACE_ID) -> None:
    if db.execute("SELECT COUNT(*) FROM policies WHERE workspace_id=?", (workspace_id,)).fetchone()[0]:
        return
    stamp = now_iso()
    start = "2026-04-01"
    defaults = [
        ("TRV-LODGE", "Lodging reimbursement", "Lodging", 7500),
        ("TRV-GROUND", "Ground transport reimbursement", "Ground transport", 2500),
        ("TRV-MEAL", "Team meal reimbursement", "Team meal", 5000),
        ("TRV-AIR", "Air travel reimbursement", "Air travel", 25000),
        ("TRV-OTHER", "Other expense reimbursement", "Other", 5000),
    ]
    db.executemany(
        "INSERT INTO policies(id,policy_key,name,category,version,max_amount,requires_invoice,effective_from,note,created_at,workspace_id) VALUES(?,?,?,?,1,?,1,?,?,?,?)",
        [((f"{key}-v1" if workspace_id == DEFAULT_WORKSPACE_ID else f"{workspace_id}-{key}-v1"), key, name, category, limit, start, "Seeded FY26 reimbursement policy · initial version", stamp, workspace_id) for key, name, category, limit in defaults],
    )


def append_audit(case_id: str, event: str, detail: str, actor: str = "Decision engine", workspace_id: str = DEFAULT_WORKSPACE_ID) -> dict[str, Any]:
    with LOCK, connect() as db:
        db.execute("BEGIN IMMEDIATE")
        last = db.execute("SELECT event_hash FROM audit_events WHERE workspace_id=? ORDER BY sequence DESC LIMIT 1", (workspace_id,)).fetchone()
        previous_hash = last["event_hash"] if last else "GENESIS"
        sequence = db.execute("SELECT COALESCE(MAX(sequence),0)+1 FROM audit_events").fetchone()[0]
        occurred_at = now_iso()
        payload = {
            "sequence": sequence, "case_id": case_id, "event": event,
            "actor": actor, "detail": detail, "occurred_at": occurred_at,
            "previous_hash": previous_hash,
        }
        event_hash = hashlib.sha256(f"{previous_hash}|{canonical(payload)}".encode("utf-8")).hexdigest()
        db.execute(
            "INSERT INTO audit_events(sequence,case_id,event,actor,detail,occurred_at,previous_hash,event_hash,payload_json,workspace_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (sequence, case_id, event, actor, detail, occurred_at, previous_hash, event_hash, canonical(payload), workspace_id),
        )
        db.commit()
    result = {**payload, "hash": event_hash}
    queue_webhook_delivery(workspace_id, result)
    return result


def get_policy(db: sqlite3.Connection, category: str, when: str, workspace_id: str = DEFAULT_WORKSPACE_ID) -> sqlite3.Row | None:
    return db.execute(
        "SELECT * FROM policies WHERE workspace_id=? AND lower(category)=lower(?) AND approval_status='APPROVED' AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) ORDER BY version DESC LIMIT 1",
        (workspace_id, category, when, when),
    ).fetchone()


def insert_case(
    db: sqlite3.Connection, *, case_id: str, employee: str, department: str, category: str,
    claimed: float, invoice_amount: float | None, invoice_no: str, vendor: str,
    transaction_date: str, duplicate_flag: bool = False, archived: bool = False,
    submitted_at: str | None = None, policy_limit_override: float | None = None,
    workspace_id: str = DEFAULT_WORKSPACE_ID, created_by: str = "System", status: str = "SUBMITTED",
) -> None:
    submitted = submitted_at or now_iso()
    policy = get_policy(db, category, transaction_date, workspace_id)
    if policy is None:
        policy = get_policy(db, "Other", transaction_date, workspace_id)
    if policy is None:
        raise HTTPException(422, f"No active reimbursement policy for {category} on {transaction_date}.")
    limit = float(policy_limit_override if policy_limit_override is not None else policy["max_amount"])
    initials = "".join(part[0].upper() for part in employee.split()[:2])
    stamp = now_iso()
    db.execute(
        """INSERT INTO cases(id,employee,initials,department,category,transaction_date,submitted_at,claimed,
           declared_invoice_amount,invoice_amount,invoice_no,vendor,policy_id,policy_version,policy_limit,
           duplicate_flag,is_archived,created_at,updated_at,workspace_id,created_by,status)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (case_id, employee, initials, department, category, transaction_date, submitted, claimed,
         invoice_amount, invoice_amount, invoice_no.strip(), vendor.strip(), policy["id"], policy["version"],
         limit, int(duplicate_flag), int(archived), stamp, stamp, workspace_id, created_by, status),
    )


def seed_cases(db: sqlite3.Connection) -> None:
    today = date.today().isoformat()
    seeds = [
        ("TC-10126", "Historical sample", "Archive", "Lodging", 8400, 8400, "INV-88214", "The Fern Residency", "2026-11-20", False, True),
        ("TC-10482", "Ananya Patel", "Product · Bengaluru", "Lodging", 9400, 8400, "INV-88214", "The Fern Residency", today, False, False),
        ("TC-10481", "Karan Sharma", "Engineering · Mumbai", "Ground transport", 1280, 1280, "UB-915038", "Uber India", today, False, False),
        ("TC-10479", "Rhea Mehta", "Sales · Delhi", "Team meal", 8600, 8600, "DL-003492", "Olive Bar & Kitchen", "2026-11-30", False, False),
        ("TC-10473", "Jay Iyer", "People · Chennai", "Lodging", 12000, None, "", "Unknown", "2026-11-30", False, False),
    ]
    for case_id, employee, department, category, claimed, invoice, invoice_no, vendor, tx_date, duplicate_flag, archived in seeds:
        insert_case(db, case_id=case_id, employee=employee, department=department, category=category,
                    claimed=claimed, invoice_amount=invoice, invoice_no=invoice_no, vendor=vendor,
                    transaction_date=tx_date, duplicate_flag=duplicate_flag, archived=archived,
                    submitted_at=now_iso())
        if not archived:
            sample_files = {
                "TC-10482": ["stay-invoice.pdf", "trip-approval.pdf"],
                "TC-10481": ["uber-receipt.pdf"],
                "TC-10479": ["restaurant-bill.jpg"],
                "TC-10473": ["booking-confirmation.pdf"],
            }.get(case_id, [])
            fixtures = {
                "stay-invoice.pdf": ({"invoice_amount": 8400, "invoice_no": "INV-88214", "vendor": "The Fern Residency", "invoice_date": "2026-11-19", "field_confidence": 0.94, "amount_quote": "Grand total: ₹8,400", "invoice_no_quote": "Invoice No: INV-88214", "vendor_quote": "The Fern Residency"}, "The Fern Residency\nTax Invoice\nInvoice No: INV-88214\nDate: 19/11/2026\nGrand total: ₹8,400"),
                "trip-approval.pdf": ({"field_confidence": 0.92}, "Business travel approval · Bengaluru · 18–20 Nov 2026"),
                "uber-receipt.pdf": ({"invoice_amount": 1280, "invoice_no": "UB-915038", "vendor": "Uber India", "invoice_date": "2026-12-01", "field_confidence": 0.96, "amount_quote": "Total amount: ₹1,280", "invoice_no_quote": "Receipt No: UB-915038", "vendor_quote": "Uber India"}, "Uber India\nReceipt No: UB-915038\nDate: 01/12/2026\nTotal amount: ₹1,280"),
                "restaurant-bill.jpg": ({"invoice_amount": 8600, "invoice_no": "DL-003492", "vendor": "Olive Bar and Kitchen", "invoice_date": "2026-11-30", "field_confidence": 0.91, "amount_quote": "Total: ₹8,600", "invoice_no_quote": "Invoice # DL-003492", "vendor_quote": "Olive Bar & Kitchen"}, "Olive Bar & Kitchen\nInvoice # DL-003492\nDate: 30/11/2026\nTotal: ₹8,600"),
                "booking-confirmation.pdf": ({"vendor": "City Centre Hotel", "field_confidence": 0.9, "vendor_quote": "City Centre Hotel"}, "City Centre Hotel\nBooking confirmation\nStay dates: 28–30 Nov 2026\nPayment status: pending"),
            }
            for filename in sample_files:
                doc_id = f"DOC-{uuid.uuid4().hex[:12].upper()}"
                ext = Path(filename).suffix.lower()
                facts, sample_text = fixtures[filename]
                db.execute(
                    "INSERT INTO documents(id,case_id,filename,stored_name,mime_type,file_size,sha256,status,extraction_method,extracted_text,extracted_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (doc_id, case_id, filename, None, "application/pdf" if ext == ".pdf" else "image/jpeg", 0,
                     hashlib.sha256(f"fixture:{case_id}:{filename}".encode()).hexdigest(), "SAMPLE FIXTURE", "scenario fixture", sample_text,
                     canonical({"facts": facts, "amount_quote": facts.get("amount_quote"), "vendor_quote": facts.get("vendor_quote"), "invoice_no_quote": facts.get("invoice_no_quote")}), now_iso()),
                )
    db.commit()
    for _, employee, _, _, _, _, _, _, _, _, archived in seeds:
        case_id = next(row[0] for row in seeds if row[1] == employee)
        if not archived:
            analyze_case(case_id, actor="Seeded scenario")
    db.commit()


AMOUNT_LABEL = re.compile(r"(?i)(?:grand\s+total|invoice\s+(?:total|amount)|total\s+(?:amount|due|payable|incl(?:usive)?\s+tax)?|amount\s+payable|net\s+payable)\s*[:\-]?\s*(?:INR|Rs\.?|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)")
AMOUNT_CURRENCY = re.compile(r"(?i)(?:₹|INR\s*|Rs\.?\s*)([0-9][0-9,]*(?:\.\d{1,2})?)")
INVOICE_NO = re.compile(r"(?i)\b(?:invoice\s*(?:number|no\.?|#)?\s*[:#\-]?\s*|inv(?:oice)?[-:#]\s*)([A-Z0-9][A-Z0-9/\-]{2,})")
DATE_PATTERN = re.compile(r"\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\b")
PAYMENT_STATUS = re.compile(r"(?i)(?:payment\s+status|payment|paid\s+status)\s*[:\-]\s*(paid|pending|unpaid|settled|completed|failed|refunded)")
VENDOR_LABEL = re.compile(r"(?i)^\s*(?:vendor|merchant|supplier|hotel|service\s+provider)\s*[:\-]\s*(.+?)\s*$")


def extract_facts(text: str) -> dict[str, Any]:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    amount_match = next((match for line in lines for match in AMOUNT_LABEL.finditer(line)), None)
    method = "labeled total" if amount_match else "currency pattern"
    if amount_match is None:
        amount_match = next((match for line in lines for match in AMOUNT_CURRENCY.finditer(line)), None)
    amount = None
    if amount_match:
        try:
            amount = float(amount_match.group(1).replace(",", ""))
        except ValueError:
            amount = None
    inv_match = next((match for line in lines for match in INVOICE_NO.finditer(line)), None)
    date_match = next((match for line in lines for match in DATE_PATTERN.finditer(line)), None)
    payment_match = next((match for line in lines for match in PAYMENT_STATUS.finditer(line)), None)
    excluded = ("invoice", "receipt", "tax invoice", "bill to", "date:", "gstin", "phone:", "www.")
    vendor_match = next((match for line in lines for match in [VENDOR_LABEL.match(line)] if match), None)
    vendor = vendor_match.group(1).strip() if vendor_match else next((line for line in lines[:10] if len(line) > 2 and not line.startswith("[Page ") and not any(token in line.casefold() for token in excluded)), None)
    return {
        "invoice_amount": amount,
        "amount_method": method if amount is not None else None,
        "invoice_no": inv_match.group(1).rstrip("./-") if inv_match else None,
        "invoice_date": date_match.group(1) if date_match else None,
        "payment_status": payment_match.group(1).casefold() if payment_match else None,
        "vendor": vendor[:160] if vendor else None,
        "field_confidence": 0.9 if amount is not None and method == "labeled total" else 0.78 if amount is not None else 0,
    }


def ocr_image(image: Image.Image) -> tuple[str, str, float, list[dict[str, Any]]]:
    global RAPIDOCR_ENGINE
    normalized = ImageOps.exif_transpose(image).convert("RGB")
    if RapidOCR is not None:
        try:
            with OCR_LOCK:
                if RAPIDOCR_ENGINE is None:
                    RAPIDOCR_ENGINE = RapidOCR()
                result = RAPIDOCR_ENGINE(np.asarray(normalized))
            recognized = [str(value).strip() for value in (getattr(result, "txts", None) or ())]
            scores = [float(value) for value in (getattr(result, "scores", None) or ())]
            lines = [{"text": line, "confidence": max(0.0, min(1.0, scores[index])) if index < len(scores) else 0.72}
                     for index, line in enumerate(recognized) if line]
            text = "\n".join(line["text"] for line in lines)
            if text:
                confidence = sum(line["confidence"] for line in lines) / len(lines)
                return text, "RapidOCR · offline", confidence, lines
        except Exception as rapid_error:
            if not shutil.which("tesseract"):
                return "", f"OCR_FAILED · {type(rapid_error).__name__}: {str(rapid_error)[:120]}", 0.0, []
    if shutil.which("tesseract"):
        try:
            data = pytesseract.image_to_data(normalized, config="--psm 6", output_type=pytesseract.Output.DICT)
            grouped: dict[tuple[str, str, str], list[tuple[str, float]]] = {}
            for index, token in enumerate(data.get("text", [])):
                token = str(token).strip()
                try:
                    score = float(data["conf"][index]) / 100
                except (ValueError, TypeError, IndexError):
                    score = -1
                if token and score >= 0:
                    key = (str(data["block_num"][index]), str(data["par_num"][index]), str(data["line_num"][index]))
                    grouped.setdefault(key, []).append((token, max(0.0, min(1.0, score))))
            lines = [{"text": " ".join(token for token, _ in values), "confidence": sum(score for _, score in values) / len(values)}
                     for values in grouped.values() if values]
            if lines:
                text = "\n".join(line["text"] for line in lines)
                confidence = sum(line["confidence"] for line in lines) / len(lines)
                return text, "Tesseract OCR · fallback", confidence, lines
        except Exception:
            text = pytesseract.image_to_string(normalized, config="--psm 6")
            if text.strip():
                lines = [{"text": line.strip(), "confidence": 0.72} for line in text.splitlines() if line.strip()]
                return text, "Tesseract OCR · fallback", 0.72, lines
    if RapidOCR is None:
        return "", "OCR_UNAVAILABLE · restart the app to install the bundled OCR engine", 0.0, []
    return "", "NO_TEXT_FOUND · RapidOCR found no readable text", 0.0, []


def extract_document(path: Path, extension: str) -> tuple[str, str, str, float | None, list[dict[str, Any]]]:
    if extension == ".pdf":
        chunks: list[str] = []
        ocr_confidences: list[float] = []
        ocr_methods: set[str] = set()
        ocr_lines: list[dict[str, Any]] = []
        with pymupdf.open(path) as document:
            if document.is_encrypted:
                raise HTTPException(422, "Encrypted PDFs cannot be processed. Please upload an unlocked copy.")
            for page_index, page in enumerate(document, start=1):
                page_text = page.get_text("text").strip()
                if not page_text:
                    pixmap = page.get_pixmap(matrix=pymupdf.Matrix(1.8, 1.8), alpha=False)
                    image = Image.open(io.BytesIO(pixmap.tobytes("png")))
                    page_text, method, confidence, page_lines = ocr_image(image)
                    ocr_lines.extend(page_lines)
                    ocr_methods.add(method.split(" · ")[0])
                    if confidence:
                        ocr_confidences.append(confidence)
                if page_text:
                    chunks.append(f"[Page {page_index}]\n{page_text}")
        text = "\n\n".join(chunks)
        method = "PDF text + " + ", ".join(sorted(ocr_methods)) if ocr_methods else "PyMuPDF text extraction"
        confidence = sum(ocr_confidences) / len(ocr_confidences) if ocr_confidences else None
        status = "PROCESSED" if text.strip() else "OCR_UNAVAILABLE" if "OCR_UNAVAILABLE" in ocr_methods else "OCR_FAILED" if "OCR_FAILED" in ocr_methods else "NO_TEXT_FOUND"
        return text, method, status, confidence, ocr_lines
    if extension in {".png", ".jpg", ".jpeg"}:
        try:
            with Image.open(path) as image:
                text, method, confidence, ocr_lines = ocr_image(image)
        except Exception as exc:
            raise HTTPException(422, f"Image could not be decoded: {exc}") from exc
        status = "PROCESSED" if text.strip() else "OCR_UNAVAILABLE" if method.startswith("OCR_UNAVAILABLE") else "OCR_FAILED" if method.startswith("OCR_FAILED") else "NO_TEXT_FOUND"
        return text, method, status, confidence if confidence else None, ocr_lines
    if extension == ".csv":
        with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as file:
            rows = list(csv.reader(file))
        if not rows:
            return "", "CSV parser", "PROCESSED", None, []
        headers = [value.strip() for value in rows[0]]
        text = "\n".join(f"{header}: {value.strip()}" for row in rows[1:] for header, value in zip(headers, row) if header and value.strip())
        return text, "CSV parser", "PROCESSED", None, []
    if extension == ".xlsx":
        workbook = load_workbook(path, read_only=True, data_only=True)
        chunks = []
        for sheet in workbook.worksheets:
            rows = list(sheet.iter_rows(values_only=True))
            if not rows:
                continue
            headers = [str(value).strip() if value is not None else "" for value in rows[0]]
            chunks.append(f"[Sheet {sheet.title}]")
            chunks.extend(f"{header}: {value}" for row in rows[1:] for header, value in zip(headers, row) if header and value is not None)
        workbook.close()
        return "\n".join(chunks), "OpenPyXL spreadsheet parser", "PROCESSED", None, []
    raw = path.read_text(encoding="utf-8-sig", errors="replace")
    if extension == ".json":
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise HTTPException(422, f"JSON document is invalid: {exc.msg}.") from exc
        flattened: list[str] = []
        def flatten(value: Any, prefix: str = "") -> None:
            if isinstance(value, dict):
                for key, item in value.items():
                    flatten(item, f"{prefix} {str(key).replace('_', ' ')}".strip())
            elif isinstance(value, list):
                for item in value:
                    flatten(item, prefix)
            else:
                flattened.append(f"{prefix}: {value}")
        flatten(payload)
        return "\n".join(flattened), "JSON parser", "PROCESSED", None, []
    return raw, "UTF-8 text parser", "PROCESSED", None, []


def get_documents(db: sqlite3.Connection, case_id: str) -> list[sqlite3.Row]:
    return db.execute("SELECT * FROM documents WHERE case_id=? ORDER BY created_at,filename", (case_id,)).fetchall()


def add_evidence(
    items: list[dict[str, Any]], *, case_id: str, field: str, value: Any,
    source_document_id: str | None, source_name: str, page: int | None,
    quote: str, method: str, confidence: float, status: str = "UNVERIFIED",
) -> dict[str, Any]:
    evidence_id = "EV-" + hashlib.sha256(f"{case_id}|{field}|{source_document_id}|{value}|{quote}".encode()).hexdigest()[:12].upper()
    item = {
        "id": evidence_id, "case_id": case_id, "field": field,
        "value": str(value), "source_document_id": source_document_id,
        "source_name": source_name, "page": page, "quote": quote[:420],
        "method": method, "confidence": round(float(confidence), 3), "status": status,
    }
    items.append(item)
    return item


def analyze_case(case_id: str, actor: str = "Decision engine", workspace_id: str = DEFAULT_WORKSPACE_ID) -> dict[str, Any]:
    with LOCK, connect() as db:
        row = db.execute("SELECT * FROM cases WHERE id=? AND workspace_id=?", (case_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Case not found.")
        policy = db.execute("SELECT * FROM policies WHERE id=? AND workspace_id=?", (row["policy_id"], workspace_id)).fetchone()
        if policy is None:
            policy = get_policy(db, row["category"], row["transaction_date"], workspace_id)
        documents = get_documents(db, case_id)
        db.execute("DELETE FROM evidence WHERE case_id=?", (case_id,))
        db.execute("DELETE FROM conflicts WHERE case_id=?", (case_id,))
        db.execute("DELETE FROM rule_results WHERE case_id=?", (case_id,))

        evidence: list[dict[str, Any]] = []
        add_evidence(evidence, case_id=case_id, field="employee", value=row["employee"], source_document_id=None,
                     source_name="Reimbursement request", page=None, quote=f"Employee: {row['employee']}", method="structured request", confidence=0.82, status="VALIDATED")
        claim_ev = add_evidence(evidence, case_id=case_id, field="claim_amount", value=row["claimed"], source_document_id=None,
                                source_name="Reimbursement request", page=None, quote=f"Requested amount: {money(row['claimed'])}", method="structured request", confidence=0.84, status="VALIDATED")
        if row["vendor"]:
            add_evidence(evidence, case_id=case_id, field="vendor", value=row["vendor"], source_document_id=None,
                         source_name="Reimbursement request", page=None, quote=f"Vendor entered: {row['vendor']}", method="structured request", confidence=0.76)
        if row["declared_invoice_amount"] is not None:
            add_evidence(evidence, case_id=case_id, field="declared_invoice_amount", value=row["declared_invoice_amount"], source_document_id=None,
                         source_name="Reimbursement request", page=None, quote=f"Invoice amount entered: {money(row['declared_invoice_amount'])}", method="structured request", confidence=0.76)
        if row["invoice_no"]:
            add_evidence(evidence, case_id=case_id, field="invoice_number", value=row["invoice_no"], source_document_id=None,
                         source_name="Reimbursement request", page=None, quote=f"Invoice number entered: {row['invoice_no']}", method="structured request", confidence=0.76)

        extracted_amounts: list[dict[str, Any]] = []
        extracted_invoices: list[dict[str, Any]] = []
        extracted_vendors: list[dict[str, Any]] = []
        for document in documents:
            doc_json = json.loads(document["extracted_json"] or "{}")
            facts = doc_json.get("facts", {})
            text = document["extracted_text"] or ""
            method = document["extraction_method"] or "unknown"
            confidence = facts.get("field_confidence", 0.72)
            field_confidences = facts.get("field_confidences", {})
            if facts.get("invoice_amount") is not None:
                amount_confidence = float(field_confidences.get("invoice_amount", confidence))
                ev = add_evidence(evidence, case_id=case_id, field="invoice_amount", value=facts["invoice_amount"], source_document_id=document["id"],
                                  source_name=document["filename"], page=doc_json.get("amount_page"), quote=doc_json.get("amount_quote", ""), method=method,
                                  confidence=amount_confidence, status="NEEDS_REVIEW" if amount_confidence < 0.72 else "EXTRACTED")
                extracted_amounts.append({"value": float(facts["invoice_amount"]), "evidence": ev, "doc": document})
            if facts.get("invoice_no"):
                invoice_confidence = float(field_confidences.get("invoice_number", max(0.68, confidence - 0.05)))
                ev = add_evidence(evidence, case_id=case_id, field="invoice_number", value=facts["invoice_no"], source_document_id=document["id"],
                                  source_name=document["filename"], page=None, quote=facts.get("invoice_no_quote", ""), method=method, confidence=invoice_confidence, status="NEEDS_REVIEW" if invoice_confidence < 0.72 else "EXTRACTED")
                extracted_invoices.append({"value": facts["invoice_no"], "evidence": ev, "doc": document})
            if facts.get("vendor"):
                vendor_confidence = float(field_confidences.get("vendor", max(0.62, confidence - 0.08)))
                ev = add_evidence(evidence, case_id=case_id, field="vendor", value=facts["vendor"], source_document_id=document["id"],
                                  source_name=document["filename"], page=1, quote=facts.get("vendor_quote", ""), method=method, confidence=vendor_confidence, status="NEEDS_REVIEW" if vendor_confidence < 0.72 else "EXTRACTED")
                extracted_vendors.append({"value": facts["vendor"], "evidence": ev, "doc": document})
            if facts.get("invoice_date"):
                date_confidence = float(field_confidences.get("invoice_date", max(0.62, confidence - 0.12)))
                add_evidence(evidence, case_id=case_id, field="invoice_date", value=facts["invoice_date"], source_document_id=document["id"],
                             source_name=document["filename"], page=None, quote=facts.get("invoice_date_quote", ""), method=method, confidence=date_confidence, status="NEEDS_REVIEW" if date_confidence < 0.72 else "EXTRACTED")
            if facts.get("payment_status"):
                payment_confidence = float(field_confidences.get("payment_status", max(0.62, confidence - 0.1)))
                add_evidence(evidence, case_id=case_id, field="payment_status", value=facts["payment_status"], source_document_id=document["id"],
                             source_name=document["filename"], page=None, quote=facts.get("payment_status_quote", ""), method=method, confidence=payment_confidence, status="NEEDS_REVIEW" if payment_confidence < 0.72 else "EXTRACTED")
            if document["status"].startswith("OCR_UNAVAILABLE") or document["status"] == "NO_TEXT_FOUND":
                add_evidence(evidence, case_id=case_id, field="document_readability", value="OCR unavailable", source_document_id=document["id"],
                             source_name=document["filename"], page=None, quote="No readable text was extracted. The source may be scanned, blank, or unsupported by the configured OCR tool.", method=method, confidence=0.2, status="NEEDS_REVIEW")

        corrections = {item["evidence_id"]: item for item in db.execute("SELECT * FROM evidence_corrections WHERE case_id=? ORDER BY created_at", (case_id,)).fetchall()}
        for item in evidence:
            correction = corrections.get(item["id"])
            if not correction:
                continue
            item["value"] = correction["corrected_value"]
            item["status"] = "HUMAN_CORRECTED"
            item["method"] = f"{item['method']} · reviewer correction"
            for source in extracted_amounts:
                if source["evidence"]["id"] == item["id"]:
                    try:
                        source["value"] = float(item["value"])
                    except ValueError as exc:
                        raise HTTPException(422, "Corrected invoice amount must be numeric.") from exc
            for source in extracted_invoices:
                if source["evidence"]["id"] == item["id"]:
                    source["value"] = item["value"]
            for source in extracted_vendors:
                if source["evidence"]["id"] == item["id"]:
                    source["value"] = item["value"]

        extracted_amounts.sort(key=lambda item: item["evidence"]["confidence"], reverse=True)
        declared_amount = row["declared_invoice_amount"]
        for item in evidence:
            correction = corrections.get(item["id"])
            if correction and item["field"] == "declared_invoice_amount":
                try:
                    declared_amount = float(item["value"])
                except ValueError as exc:
                    raise HTTPException(422, "Corrected invoice amount must be numeric.") from exc
        effective_invoice = extracted_amounts[0]["value"] if extracted_amounts else declared_amount
        effective_invoice_no = extracted_invoices[0]["value"] if extracted_invoices else row["invoice_no"]
        effective_vendor = extracted_vendors[0]["value"] if extracted_vendors else row["vendor"]
        if not extracted_invoices:
            effective_invoice_no = next((item["value"] for item in evidence if item["field"] == "invoice_number"), effective_invoice_no)
        if not extracted_vendors:
            effective_vendor = next((item["value"] for item in evidence if item["field"] == "vendor"), effective_vendor)
        policy_limit = float(policy["max_amount"]) if policy else float(row["policy_limit"])
        policy_ref = f"{policy['policy_key']} · v{policy['version']}" if policy else "No active policy"

        duplicate_match = None
        normalized_invoice = normalize(effective_invoice_no)
        normalized_vendor = normalize(effective_vendor)
        if normalized_invoice and normalized_vendor:
            candidates = db.execute("SELECT id,employee,vendor,invoice_no FROM cases WHERE id<>? AND invoice_no<>'' AND workspace_id=?", (case_id, workspace_id)).fetchall()
            for candidate in candidates:
                same_invoice = normalize(candidate["invoice_no"]) == normalized_invoice
                vendor_similarity = SequenceMatcher(None, normalize(candidate["vendor"]), normalized_vendor).ratio()
                if same_invoice and vendor_similarity >= 0.82:
                    duplicate_match = {"case_id": candidate["id"], "employee": candidate["employee"], "vendor": candidate["vendor"], "invoice_no": candidate["invoice_no"]}
                    break

        conflicts: list[dict[str, Any]] = []
        rules: list[dict[str, Any]] = []
        def conflict(kind: str, severity: str, title: str, explanation: str, evidence_ids: list[str], refs: list[str], method_name: str) -> dict[str, Any]:
            item = {"id": "CF-" + hashlib.sha256(f"{case_id}|{kind}|{explanation}".encode()).hexdigest()[:12].upper(),
                    "type": kind, "severity": severity, "title": title, "explanation": explanation,
                    "evidence_ids": evidence_ids, "source_refs": refs, "detection_method": method_name, "status": "OPEN"}
            conflicts.append(item)
            return item
        def rule(code: str, name: str, status: str, detail: str, ids: list[str] | None = None) -> dict[str, Any]:
            item = {"id": f"{case_id}:{code}", "rule_code": code, "name": name, "status": status,
                    "detail": detail, "policy_ref": policy_ref, "evidence_ids": ids or []}
            rules.append(item)
            return item

        has_invoice = bool(extracted_amounts)
        missing = not has_invoice
        mismatch = effective_invoice is not None and abs(float(row["claimed"]) - float(effective_invoice)) > 0.01
        amount_conflict_ids = [claim_ev["id"]] + ([extracted_amounts[0]["evidence"]["id"]] if extracted_amounts else [])
        if row["declared_invoice_amount"] is not None and extracted_amounts and abs(row["declared_invoice_amount"] - extracted_amounts[0]["value"]) > 0.01:
            conflict("source_amount_disagreement", "high", "Entered invoice amount disagrees with the document",
                     f"The submitted form lists {money(row['declared_invoice_amount'])}; {extracted_amounts[0]['doc']['filename']} yields {money(extracted_amounts[0]['value'])}.",
                     [e["id"] for e in evidence if e["field"] in {"declared_invoice_amount", "invoice_amount"}],
                     ["Reimbursement request", extracted_amounts[0]["doc"]["filename"]], "Numeric source comparison")
        if mismatch:
            invoice_source = extracted_amounts[0]["doc"]["filename"] if extracted_amounts else "Reimbursement request · entered invoice amount"
            conflict("claim_invoice_mismatch", "high", "Claim amount differs from invoice evidence",
                     f"The claim is {money(row['claimed'])}; the invoice evidence supports {money(effective_invoice)}, a variance of {money(abs(row['claimed'] - effective_invoice))}.",
                     amount_conflict_ids, ["Reimbursement request", invoice_source], "Deterministic numeric comparison")
        for left_index, left in enumerate(extracted_amounts):
            for right in extracted_amounts[left_index + 1:]:
                if abs(left["value"] - right["value"]) > 0.01:
                    conflict("document_amount_disagreement", "high", "Source documents report different invoice totals",
                             f"{left['doc']['filename']} reports {money(left['value'])}; {right['doc']['filename']} reports {money(right['value'])}.",
                             [left["evidence"]["id"], right["evidence"]["id"]], [left["doc"]["filename"], right["doc"]["filename"]],
                             "Cross-document numeric comparison")
        over_limit = float(row["claimed"]) > policy_limit
        if over_limit:
            conflict("policy_limit_exceeded", "high", "Claim exceeds the active policy limit",
                     f"The claim is {money(row['claimed'])}; policy {policy_ref} allows up to {money(policy_limit)} for {row['category']}.",
                     [claim_ev["id"]], ["Reimbursement request", policy_ref], "Versioned deterministic policy rule")
        if missing:
            conflict("missing_invoice", "high", "Required invoice amount is missing",
                     "No invoice total could be verified. A booking confirmation alone does not establish the amount paid.",
                     [claim_ev["id"]], ["Reimbursement request"], "Required-evidence completeness check")
        if duplicate_match or row["duplicate_flag"]:
            match_text = f"matches case {duplicate_match['case_id']} ({duplicate_match['employee']})" if duplicate_match else "was manually flagged as a possible duplicate"
            conflict("duplicate_invoice", "high", "Possible duplicate invoice", f"Invoice {effective_invoice_no or 'number unavailable'} from {effective_vendor or 'vendor unavailable'} {match_text}.",
                     [ev["id"] for ev in evidence if ev["field"] in {"invoice_number", "vendor"}],
                     ["Invoice/vendor evidence", duplicate_match["case_id"] if duplicate_match else "Reviewer flag"], "Invoice-number and vendor entity resolution")
        payment_records = [item for item in evidence if item["field"] == "payment_status"]
        status_groups = {"paid" if item["value"] in {"paid", "settled", "completed"} else "unpaid" if item["value"] in {"pending", "unpaid", "failed", "refunded"} else item["value"] for item in payment_records}
        if len(status_groups) > 1:
            conflict("payment_status_contradiction", "high", "Documents disagree about payment status",
                     "One source indicates payment is complete while another indicates it is not settled.",
                     [item["id"] for item in payment_records], [item["source_name"] for item in payment_records], "Structured semantic status comparison")
        invoice_dates = [item for item in evidence if item["field"] == "invoice_date"]
        try:
            transaction_date = date.fromisoformat(row["transaction_date"])
            for item in invoice_dates:
                raw_date = item["value"]
                parsed_date = date.fromisoformat(raw_date) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw_date) else datetime.strptime(raw_date, "%d/%m/%Y").date() if "/" in raw_date else datetime.strptime(raw_date, "%d-%m-%Y").date()
                if parsed_date > transaction_date + timedelta(days=14) or parsed_date < transaction_date - timedelta(days=365):
                    conflict("temporal_evidence_anomaly", "medium", "Invoice date is outside the expected transaction window",
                             f"Invoice date {parsed_date.isoformat()} is unusual for transaction date {transaction_date.isoformat()}.",
                             [item["id"]], [item["source_name"]], "Date-range validation")
        except (ValueError, TypeError):
            pass

        low_confidence_evidence = [item for item in evidence if item["source_document_id"] and item["status"] == "NEEDS_REVIEW" and item["field"] != "document_readability"]
        if low_confidence_evidence:
            low_confidence_sources = sorted({item["source_name"] for item in low_confidence_evidence})
            conflict("low_confidence_extraction", "medium", "OCR fields need human verification",
                     f"{len(low_confidence_evidence)} extracted field(s) fell below the confidence threshold and should be checked against the source.",
                     [item["id"] for item in low_confidence_evidence], low_confidence_sources, "Per-line OCR confidence threshold")

        if extracted_amounts and row["declared_invoice_amount"] is not None and abs(row["declared_invoice_amount"] - extracted_amounts[0]["value"]) > 0.01:
            invoice_check = "FAILED"
            invoice_detail = "Entered invoice amount does not match the source document."
        elif missing:
            invoice_check = "INSUFFICIENT_EVIDENCE"
            invoice_detail = "An invoice total is required before the claim can be decided."
        elif mismatch:
            invoice_check = "FAILED"
            invoice_detail = f"Claim and invoice differ by {money(abs(row['claimed'] - effective_invoice))}."
        else:
            invoice_check = "PASSED"
            invoice_detail = "Claim amount agrees with the available invoice amount."
        rule("TRV-01", "Required invoice and amount consistency", invoice_check, invoice_detail, amount_conflict_ids)
        rule("TRV-04", "Category reimbursement maximum", "FAILED" if over_limit else "PASSED",
             f"{money(row['claimed'])} requested against a {money(policy_limit)} cap under {policy_ref}.", [claim_ev["id"]])
        rule("TRV-07", "Duplicate invoice screen", "REQUIRES_REVIEW" if duplicate_match or row["duplicate_flag"] else "PASSED",
             f"Possible matching record {duplicate_match['case_id']} found." if duplicate_match else "No matching vendor and invoice-number pair was found.",
             [ev["id"] for ev in evidence if ev["field"] in {"invoice_number", "vendor"}])
        rule("TRV-08", "Source provenance available", "PASSED" if documents or row["declared_invoice_amount"] is not None else "INSUFFICIENT_EVIDENCE",
             f"{len(documents)} file record(s) and {len(evidence)} evidence fact(s) linked to this case.", [item["id"] for item in evidence])
        rule("TRV-12", "Policy effective on transaction date", "PASSED" if policy else "FAILED",
             f"{policy_ref} applies on {row['transaction_date']}." if policy else "No approved policy covers this transaction date.", [])
        rule("TRV-13", "OCR field confidence", "REQUIRES_REVIEW" if low_confidence_evidence else "PASSED",
             f"{len(low_confidence_evidence)} field(s) are below the extraction confidence threshold." if low_confidence_evidence else "Extracted OCR fields meet the configured confidence threshold.",
             [item["id"] for item in low_confidence_evidence])

        uncertainty_conflict = any(item["type"] != "policy_limit_exceeded" and item["severity"] in {"high", "medium"} for item in conflicts)
        uncertain = missing or mismatch or bool(duplicate_match) or bool(row["duplicate_flag"]) or (extracted_amounts and row["declared_invoice_amount"] is not None and invoice_check == "FAILED") or uncertainty_conflict or not policy
        if uncertain:
            decision = "MANUAL REVIEW"
        elif over_limit:
            decision = "REJECT"
        else:
            decision = "APPROVE"

        usable_scores = [item["confidence"] for item in evidence if item["field"] not in {"employee", "claim_amount"}]
        avg_source_score = sum(usable_scores) / len(usable_scores) if usable_scores else 0.35
        coverage_fields = {"vendor", "invoice_number", "invoice_amount", "invoice_date"}
        found_fields = {item["field"] for item in evidence}
        coverage = len(coverage_fields & found_fields) / len(coverage_fields)
        base_confidence = round(48 + coverage * 30 + avg_source_score * 22)
        if mismatch:
            base_confidence -= 11
        if over_limit:
            base_confidence -= 7
        if duplicate_match or row["duplicate_flag"]:
            base_confidence -= 14
        if missing:
            base_confidence -= 22
        if any(item["status"] == "NEEDS_REVIEW" for item in evidence):
            base_confidence -= 9
        feedback_rows = db.execute("SELECT f.case_id,f.recommendation_correct FROM feedback f JOIN cases c ON c.id=f.case_id WHERE c.workspace_id=? AND f.approval_status='APPROVED' ORDER BY f.created_at DESC,f.id DESC", (workspace_id,)).fetchall()
        calibration_rows = calibration_feedback_sample(feedback_rows, case_id)
        n_feedback = len(calibration_rows)
        correct_count = sum(int(item["recommendation_correct"]) for item in calibration_rows)
        posterior_accuracy = (correct_count + 8) / (n_feedback + 10)
        calibration_adjustment = max(-8, min(8, round((posterior_accuracy - 0.8) * 35))) if n_feedback else 0
        confidence = max(25, min(99, base_confidence + calibration_adjustment))

        explanation = (
            f"{decision.replace('_', ' ').title()} at {confidence}% confidence. "
            + (f"{len(conflicts)} verification issue(s) require attention. " if conflicts else "No conflicts were detected. ")
            + f"The engine compared {len(evidence)} source-linked fact(s) with policy {policy_ref}."
        )
        created_at = now_iso()
        for item in evidence:
            db.execute(
                "INSERT INTO evidence(id,case_id,field,value,source_document_id,source_name,page_number,source_quote,extraction_method,confidence,verification_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (item["id"], case_id, item["field"], item["value"], item["source_document_id"], item["source_name"], item["page"], item["quote"], item["method"], item["confidence"], item["status"], created_at),
            )
        for item in conflicts:
            db.execute(
                "INSERT INTO conflicts(id,case_id,type,severity,title,explanation,evidence_ids,source_refs,detection_method,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (item["id"], case_id, item["type"], item["severity"], item["title"], item["explanation"], canonical(item["evidence_ids"]), canonical(item["source_refs"]), item["detection_method"], item["status"], created_at),
            )
        for item in rules:
            db.execute(
                "INSERT INTO rule_results(id,case_id,rule_code,name,status,detail,policy_ref,evidence_ids,evaluated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (item["id"], case_id, item["rule_code"], item["name"], item["status"], item["detail"], item["policy_ref"], canonical(item["evidence_ids"]), created_at),
            )
        case_version = db.execute("SELECT COALESCE(MAX(version),0)+1 FROM decision_records WHERE case_id=?", (case_id,)).fetchone()[0]
        evidence_ids = [item["id"] for item in evidence]
        conflict_ids = [item["id"] for item in conflicts]
        rule_ids = [item["id"] for item in rules]
        uncertainties = [item["title"] for item in conflicts if item["severity"] in {"high", "medium", "critical"}]
        source_document_hashes = {document["id"]: document["sha256"] for document in documents}
        confidence_penalties = {
            "claim_invoice_mismatch": 11 if mismatch else 0,
            "policy_limit_exceeded": 7 if over_limit else 0,
            "possible_duplicate": 14 if duplicate_match or row["duplicate_flag"] else 0,
            "missing_invoice": 22 if missing else 0,
            "needs_review_evidence": 9 if any(item["status"] == "NEEDS_REVIEW" for item in evidence) else 0,
        }
        passed_rule_count = sum(item["status"] == "PASSED" for item in rules)
        failed_rule_count = sum(item["status"] == "FAILED" for item in rules)
        review_rule_count = sum(item["status"] == "REQUIRES_REVIEW" for item in rules)
        if decision == "MANUAL REVIEW":
            route_reasons = uncertainties[:3]
            if not policy:
                route_reasons.append("No approved policy covers the transaction date")
            route_basis = "; ".join(route_reasons) or "Required evidence or a policy check needs human verification"
        elif decision == "REJECT":
            route_basis = f"the request exceeds the {policy_ref} reimbursement limit"
        else:
            route_basis = f"required evidence and checks passed under {policy_ref}"
        trace = {
            "schema_version": "1.2", "trace_id": f"DT-{case_id}-{case_version}", "case_id": case_id, "version": case_version,
            "created_at": created_at, "decision": decision, "confidence": confidence,
            "base_confidence": base_confidence, "calibration_adjustment": calibration_adjustment,
            "calibration_feedback_count": n_feedback, "policy": {"id": policy["id"] if policy else None, "key": policy["policy_key"] if policy else None,
                "version": policy["version"] if policy else None, "name": policy["name"] if policy else None,
                "requires_invoice": bool(policy["requires_invoice"]) if policy else True, "effective_date": row["transaction_date"], "limit": policy_limit},
            "model_version": "trustchain-rules-1.2", "evidence_ids": evidence_ids,
            "confidence_inputs": {
                "coverage_fields": sorted(coverage_fields), "found_fields": sorted(coverage_fields & found_fields),
                "coverage_ratio": round(coverage, 4), "average_source_confidence": round(avg_source_score, 4),
                "base_formula": "round(48 + evidence_coverage * 30 + average_source_confidence * 22) - risk_penalties",
                "risk_penalties": confidence_penalties, "base_score": base_confidence,
                "calibration": {"method": "bounded Bayesian smoothing", "adjustment_formula": "clamp(round(((correct_count + 8) / (sample_count + 10) - 0.8) * 35), -8, 8)",
                    "posterior_accuracy": round(posterior_accuracy, 4), "correct_count": correct_count,
                    "sample_count": n_feedback, "prior_correct": 8, "prior_total": 10,
                    "adjustment": calibration_adjustment, "adjustment_bounds": [-8, 8]},
                "final_score_bounds": [25, 99],
            },
            "evidence_snapshot": [{"id": item["id"], "field": item["field"], "value": item["value"], "source_document_id": item["source_document_id"],
                                   "source_document_sha256": source_document_hashes.get(item["source_document_id"]),
                                   "source_name": item["source_name"], "page": item["page"], "quote": item["quote"], "method": item["method"],
                                   "confidence": item["confidence"], "status": item["status"]} for item in evidence],
            "conflict_ids": conflict_ids, "conflict_snapshot": conflicts,
            "rule_ids": rule_ids, "rule_snapshot": rules, "uncertainties": uncertainties,
            "reasoning_path": [
                "Validate reimbursement request and transaction fields",
                f"Extracted {len(evidence)} source-linked fact(s) from {len(documents)} uploaded document(s); invoice amount {'verified' if not missing else 'missing'}",
                f"Compared independent source values and detected {len(conflicts)} conflict(s)",
                f"Evaluated {len(rules)} checks under {policy_ref}: {passed_rule_count} passed, {failed_rule_count} failed, {review_rule_count} require review",
                f"Computed {confidence}% heuristic confidence from {coverage:.0%} evidence coverage and {n_feedback} approved calibration case(s) (adjustment {calibration_adjustment:+d})",
                f"Routed to {decision}: {route_basis}",
            ],
            "explanation": explanation,
        }
        record_id = f"DR-{uuid.uuid4().hex[:14].upper()}"
        db.execute("INSERT INTO decision_records(id,case_id,version,decision,confidence,trace_json,created_at) VALUES(?,?,?,?,?,?,?)",
                   (record_id, case_id, case_version, decision, confidence, canonical(trace), created_at))
        db.execute(
            "UPDATE cases SET invoice_amount=?,invoice_no=?,vendor=?,policy_id=?,policy_version=?,policy_limit=?,decision=?,confidence=?,base_confidence=?,calibration_adjustment=?,duplicate_found=?,missing_invoice=?,explanation=?,updated_at=?,status=?,review_status='NONE' WHERE id=? AND workspace_id=?",
            (effective_invoice, effective_invoice_no or "", effective_vendor or "", policy["id"] if policy else None, policy["version"] if policy else None,
             policy_limit, decision, confidence, base_confidence, calibration_adjustment, int(bool(duplicate_match or row["duplicate_flag"])), int(missing), explanation, now_iso(), "NEEDS_REVIEW" if decision == "MANUAL REVIEW" else "RECOMMENDED", case_id, workspace_id),
        )
        db.commit()

    append_audit(case_id, "Decision analysis completed", f"{decision} · {confidence}% confidence · {len(evidence)} evidence facts · {len(conflicts)} conflicts.", actor, workspace_id)
    return get_case(case_id, workspace_id=workspace_id)


def decode_case(row: sqlite3.Row, db: sqlite3.Connection, include_trace: bool = True) -> dict[str, Any]:
    case_id = row["id"]
    docs = get_documents(db, case_id)
    evidence_rows = db.execute("SELECT * FROM evidence WHERE case_id=? ORDER BY created_at,id", (case_id,)).fetchall()
    conflict_rows = db.execute("SELECT * FROM conflicts WHERE case_id=? ORDER BY created_at,id", (case_id,)).fetchall()
    rule_rows = db.execute("SELECT * FROM rule_results WHERE case_id=? ORDER BY rule_code", (case_id,)).fetchall()
    decisions = db.execute("SELECT * FROM decision_records WHERE case_id=? ORDER BY version", (case_id,)).fetchall()
    feedback_rows = db.execute("SELECT * FROM feedback WHERE case_id=? ORDER BY created_at", (case_id,)).fetchall()
    correction_rows = db.execute("SELECT * FROM evidence_corrections WHERE case_id=? ORDER BY created_at", (case_id,)).fetchall()
    corrections: dict[str, sqlite3.Row] = {item["evidence_id"]: item for item in correction_rows}
    pending_review = db.execute("SELECT id,actual_outcome,recommendation_correct,notes,reviewer,created_at FROM feedback WHERE case_id=? AND approval_status='PENDING_APPROVAL' ORDER BY created_at DESC LIMIT 1", (case_id,)).fetchone()
    assignment = db.execute("SELECT display_name FROM users WHERE id=?", (row["assigned_to"],)).fetchone() if row["assigned_to"] else None
    files = [doc["filename"] for doc in docs]
    return {
        "id": case_id, "employee": row["employee"], "initials": row["initials"], "department": row["department"],
        "category": row["category"], "submitted": row["submitted_at"], "transactionDate": row["transaction_date"],
        "claimed": row["claimed"], "declaredInvoiceAmount": row["declared_invoice_amount"], "invoiceAmount": row["invoice_amount"],
        "policyLimit": row["policy_limit"], "policyId": row["policy_id"], "policyVersion": row["policy_version"],
        "invoiceNo": row["invoice_no"], "vendor": row["vendor"], "files": files,
        "documents": [{"id": doc["id"], "filename": doc["filename"], "mimeType": doc["mime_type"], "fileSize": doc["file_size"],
                       "sha256": doc["sha256"], "status": doc["status"], "method": doc["extraction_method"], "createdAt": doc["created_at"],
                       "downloadUrl": f"/api/documents/{doc['id']}" if doc["stored_name"] else None} for doc in docs],
        "decision": row["decision"], "confidence": row["confidence"], "baseConfidence": row["base_confidence"],
        "status": row["status"], "reviewStatus": row["review_status"], "assignedTo": row["assigned_to"], "assignedName": assignment["display_name"] if assignment else None,
        "dueAt": row["due_at"], "priority": row["priority"], "createdBy": row["created_by"], "reopenedReason": row["reopened_reason"],
        "pendingReview": ({"id": pending_review["id"], "outcome": pending_review["actual_outcome"], "reviewer": pending_review["reviewer"], "createdAt": pending_review["created_at"], "notes": pending_review["notes"]} if pending_review else None),
        "calibrationAdjustment": row["calibration_adjustment"], "duplicate": bool(row["duplicate_found"] or row["duplicate_flag"]),
        "missing": bool(row["missing_invoice"]), "resolved": bool(row["resolved"]), "reviewerOutcome": row["final_outcome"],
        "recommendationCorrect": bool(row["recommendation_correct"]) if row["recommendation_correct"] is not None else None,
        "explanation": row["explanation"],
        "evidence": [{"id": item["id"], "field": item["field"], "value": corrections[item["id"]]["corrected_value"] if item["id"] in corrections else item["value"],
                      "originalValue": item["value"], "correctionReason": corrections[item["id"]]["reason"] if item["id"] in corrections else None,
                      "correctedBy": corrections[item["id"]]["corrected_by"] if item["id"] in corrections else None,
                      "sourceDocumentId": item["source_document_id"], "sourceName": item["source_name"], "page": item["page_number"], "quote": item["source_quote"],
                      "method": item["extraction_method"], "confidence": item["confidence"], "status": "HUMAN_CORRECTED" if item["id"] in corrections else item["verification_status"]} for item in evidence_rows],
        "conflicts": [{"id": item["id"], "type": item["type"], "severity": item["severity"], "title": item["title"],
                       "explanation": item["explanation"], "evidenceIds": json.loads(item["evidence_ids"]),
                       "sourceRefs": json.loads(item["source_refs"]), "method": item["detection_method"], "status": item["status"]} for item in conflict_rows],
        "rules": [{"id": item["id"], "code": item["rule_code"], "name": item["name"], "status": item["status"],
                   "detail": item["detail"], "policyRef": item["policy_ref"], "evidenceIds": json.loads(item["evidence_ids"])} for item in rule_rows],
        "decisionTrace": json.loads(decisions[-1]["trace_json"]) if decisions and include_trace else None,
        "decisionVersions": [{"id": item["id"], "version": item["version"], "decision": item["decision"], "confidence": item["confidence"], "createdAt": item["created_at"]} for item in decisions],
        "outcomes": [{"id": item["id"], "actualOutcome": item["actual_outcome"], "recommendationCorrect": bool(item["recommendation_correct"]),
                      "errorAttribution": item["error_attribution"], "notes": item["notes"], "reviewer": item["reviewer"], "createdAt": item["created_at"],
                      "engineDecision": item["engine_decision"], "confidenceBefore": item["confidence_before"], "approvalStatus": item["approval_status"], "approvedBy": item["approved_by"], "approvalNote": item["approval_note"]} for item in feedback_rows],
        "correctionHistory": [{"id": item["id"], "evidenceId": item["evidence_id"], "originalValue": item["original_value"], "correctedValue": item["corrected_value"], "reason": item["reason"], "correctedBy": item["corrected_by"], "createdAt": item["created_at"]} for item in correction_rows],
        "actionHistory": [{"id": item["id"], "action": item["action"], "previousValue": item["previous_value"], "newValue": item["new_value"], "reason": item["reason"], "actor": item["actor"], "createdAt": item["created_at"]} for item in db.execute("SELECT * FROM case_action_history WHERE case_id=? ORDER BY created_at", (case_id,)).fetchall()],
        "isArchived": bool(row["is_archived"]), "updatedAt": row["updated_at"],
    }


def get_case(case_id: str, include_trace: bool = True, workspace_id: str = DEFAULT_WORKSPACE_ID) -> dict[str, Any]:
    with LOCK, connect() as db:
        row = db.execute("SELECT * FROM cases WHERE id=? AND workspace_id=?", (case_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Case not found.")
        return decode_case(row, db, include_trace)


def parse_document(path: Path, filename: str, extension: str) -> tuple[str, str, str, dict[str, Any]]:
    text, method, status, ocr_confidence, ocr_lines = extract_document(path, extension)
    facts = extract_facts(text)
    if ocr_confidence is not None:
        facts["ocr_confidence"] = round(ocr_confidence, 3)
        facts["field_confidence"] = round(min(float(facts.get("field_confidence", 0.72)), max(0.45, 0.55 + 0.4 * ocr_confidence)), 3)
    if facts.get("invoice_amount") is not None:
        lines = text.splitlines()
        for index, line in enumerate(lines):
            if AMOUNT_LABEL.search(line) or AMOUNT_CURRENCY.search(line):
                facts["amount_page"] = int(re.match(r"\[Page (\d+)\]", line).group(1)) if re.match(r"\[Page (\d+)\]", line) else None
                facts["amount_quote"] = line[:420]
                break
    if facts.get("invoice_no"):
        facts["invoice_no_quote"] = next((line[:420] for line in text.splitlines() if INVOICE_NO.search(line)), "")
    if facts.get("vendor"):
        facts["vendor_quote"] = facts["vendor"]
    if facts.get("invoice_date"):
        facts["invoice_date_quote"] = next((line[:420] for line in text.splitlines() if DATE_PATTERN.search(line)), "")
    if facts.get("payment_status"):
        facts["payment_status_quote"] = next((line[:420] for line in text.splitlines() if PAYMENT_STATUS.search(line)), "")
    if ocr_lines:
        field_quotes = {
            "invoice_amount": facts.get("amount_quote", ""),
            "invoice_number": facts.get("invoice_no_quote", ""),
            "vendor": facts.get("vendor_quote", ""),
            "invoice_date": facts.get("invoice_date_quote", ""),
            "payment_status": facts.get("payment_status_quote", ""),
        }
        baselines = {
            "invoice_amount": float(facts.get("field_confidence", 0.72)),
            "invoice_number": max(0.68, float(facts.get("field_confidence", 0.72)) - 0.05),
            "vendor": max(0.62, float(facts.get("field_confidence", 0.72)) - 0.08),
            "invoice_date": max(0.62, float(facts.get("field_confidence", 0.72)) - 0.12),
            "payment_status": max(0.62, float(facts.get("field_confidence", 0.72)) - 0.1),
        }
        field_confidences: dict[str, float] = {}
        normalized_lines = [(" ".join(str(line.get("text", "")).casefold().split()), float(line.get("confidence", 0.72))) for line in ocr_lines]
        for field, quote in field_quotes.items():
            normalized_quote = " ".join(str(quote).casefold().split())
            if not normalized_quote:
                continue
            matches = [score for line, score in normalized_lines if line and (line == normalized_quote or line in normalized_quote or normalized_quote in line)]
            if matches:
                line_score = min(matches)
                extraction_ceiling = max(0.35, 0.55 + 0.4 * line_score)
                field_confidences[field] = round(max(0.2, min(baselines[field], extraction_ceiling)), 3)
        if field_confidences:
            facts["field_confidences"] = field_confidences
    if not text.strip() and status == "PROCESSED":
        status = "NO_TEXT_FOUND"
    return text, method, status, facts


init_db()


@app.get("/api/health")
def health() -> dict[str, Any]:
    rapidocr_available = RapidOCR is not None
    tesseract_available = bool(shutil.which("tesseract"))
    return {"status": "ok", "service": "TrustChain AI", "version": app.version,
            "tesseractAvailable": tesseract_available,
            "rapidOcrAvailable": rapidocr_available, "ocrEngine": "RapidOCR offline" if rapidocr_available else "Tesseract fallback" if tesseract_available else "unavailable",
            "timestamp": now_iso()}


@app.post("/api/auth/login")
def login(body: LoginRequest, response: Response) -> dict[str, Any]:
    with LOCK, connect() as db:
        user = db.execute(
            """SELECT users.*,memberships.workspace_id AS active_workspace_id,
                      memberships.role AS workspace_role,memberships.department AS workspace_department,
                      workspaces.name AS workspace_name
               FROM users JOIN workspace_memberships memberships ON memberships.user_id=users.id AND memberships.active=1
               JOIN workspaces ON workspaces.id=memberships.workspace_id AND workspaces.active=1
               WHERE users.email=? AND users.active=1
               ORDER BY CASE WHEN memberships.workspace_id=users.workspace_id THEN 0 ELSE 1 END,lower(workspaces.name)
               LIMIT 1""",
            (body.email,),
        ).fetchone()
        salt = user["password_salt"] if user else "00" * 16
        expected = user["password_hash"] if user else password_digest("not-the-password", salt)
        provided = password_digest(body.password, salt)
        if user is None or not hmac.compare_digest(provided, expected):
            raise HTTPException(401, "Email or password is incorrect.")
        token = secrets.token_urlsafe(36)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        created = datetime.now(timezone.utc)
        expires = (created + timedelta(seconds=SESSION_TTL_SECONDS)).isoformat(timespec="seconds")
        db.execute("DELETE FROM sessions WHERE expires_at<=? OR user_id=?", (now_iso(), user["id"]))
        db.execute("INSERT INTO sessions(token_hash,user_id,created_at,expires_at,workspace_id) VALUES(?,?,?,?,?)",
                   (token_hash, user["id"], created.isoformat(timespec="seconds"), expires, user["active_workspace_id"]))
        db.commit()
    response.set_cookie(SESSION_COOKIE, token, max_age=SESSION_TTL_SECONDS, httponly=True,
                        secure=COOKIE_SECURE, samesite="strict", path="/")
    response.headers["Cache-Control"] = "no-store"
    append_audit("SYSTEM", "Workspace session started", f"{user['display_name']} signed into {user['workspace_name']}.", user["display_name"], user["active_workspace_id"])
    return {"user": public_user(user), "expiresAt": expires}


@app.get("/api/auth/session")
def current_session(request: Request) -> dict[str, Any]:
    session = session_user(request.cookies.get(SESSION_COOKIE))
    if session is None:
        raise HTTPException(401, "Please sign in to continue.", headers={"Cache-Control": "no-store"})
    user, expires_at = session
    return {"user": user, "expiresAt": expires_at}


@app.get("/api/workspaces")
def list_workspaces(request: Request) -> list[dict[str, Any]]:
    user = request.state.user
    with connect() as db:
        rows = db.execute(
            """SELECT w.id,w.name,w.created_at,m.role,m.department,
                      (SELECT COUNT(*) FROM workspace_memberships members JOIN users member_users ON member_users.id=members.user_id
                       WHERE members.workspace_id=w.id AND members.active=1 AND member_users.active=1) AS member_count
               FROM workspace_memberships m JOIN workspaces w ON w.id=m.workspace_id
               WHERE m.user_id=? AND m.active=1 AND w.active=1 ORDER BY lower(w.name),w.created_at""",
            (user["id"],),
        ).fetchall()
    return [{"id": row["id"], "name": row["name"], "role": row["role"], "department": row["department"],
             "createdAt": row["created_at"], "memberCount": row["member_count"], "current": row["id"] == user["workspaceId"]}
            for row in rows]


@app.post("/api/workspaces", status_code=201)
def create_workspace(body: WorkspaceCreate, request: Request) -> dict[str, Any]:
    require_roles(request, "Workspace Administrator")
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(401, "A signed-in workspace session is required.")
    old_workspace_id = request.state.user["workspaceId"]
    workspace_id = f"WS-{uuid.uuid4().hex[:12].upper()}"
    stamp = now_iso()
    with LOCK, connect() as db:
        duplicate = db.execute("SELECT 1 FROM workspaces WHERE lower(name)=lower(?) AND active=1", (body.name,)).fetchone()
        if duplicate:
            raise HTTPException(409, "A workspace with this name already exists.")
        db.execute("INSERT INTO workspaces(id,name,created_at,active) VALUES(?,?,?,1)", (workspace_id, body.name, stamp))
        db.execute("INSERT INTO workspace_memberships(user_id,workspace_id,role,department,active,created_at) VALUES(?,?, 'Workspace Administrator', ?,1,?)",
                   (request.state.user["id"], workspace_id, request.state.user["department"], stamp))
        seed_policies(db, workspace_id)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        updated = db.execute("UPDATE sessions SET workspace_id=? WHERE token_hash=? AND user_id=?", (workspace_id, token_hash, request.state.user["id"]))
        if not updated.rowcount:
            raise HTTPException(401, "Your session expired. Please sign in again.")
        db.commit()
    append_audit("SYSTEM", "Workspace created", f"{body.name} created with an isolated policy library.", actor_name(request), workspace_id)
    append_audit("SYSTEM", "Workspace created", f"{body.name} created; administrator membership granted.", actor_name(request), old_workspace_id)
    session = session_user(token)
    if session is None:
        raise HTTPException(401, "Your session expired. Please sign in again.")
    return {"user": session[0], "expiresAt": session[1]}


@app.post("/api/workspaces/{workspace_id}/switch")
def switch_workspace(workspace_id: str, request: Request) -> dict[str, Any]:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(401, "A signed-in workspace session is required.")
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    user_id = request.state.user["id"]
    previous_workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        membership = db.execute(
            "SELECT 1 FROM workspace_memberships m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? AND m.workspace_id=? AND m.active=1 AND w.active=1",
            (user_id, workspace_id),
        ).fetchone()
        if not membership:
            raise HTTPException(404, "Workspace not found or you no longer have access.")
        updated = db.execute("UPDATE sessions SET workspace_id=? WHERE token_hash=? AND user_id=?", (workspace_id, token_hash, user_id))
        if not updated.rowcount:
            raise HTTPException(401, "Your session expired. Please sign in again.")
        db.commit()
    if previous_workspace_id != workspace_id:
        append_audit("SYSTEM", "Workspace context switched", f"Session entered workspace {workspace_id}.", actor_name(request), workspace_id)
        append_audit("SYSTEM", "Workspace context switched", f"Session left workspace {previous_workspace_id}.", actor_name(request), previous_workspace_id)
    session = session_user(token)
    if session is None:
        raise HTTPException(401, "Your session expired. Please sign in again.")
    return {"user": session[0], "expiresAt": session[1]}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response) -> dict[str, bool]:
    token = request.cookies.get(SESSION_COOKIE)
    session = session_user(token)
    if token:
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        with LOCK, connect() as db:
            db.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash,))
            db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/", httponly=True, secure=COOKIE_SECURE, samesite="strict")
    response.headers["Cache-Control"] = "no-store"
    if session:
        append_audit("SYSTEM", "Workspace session ended", f"{session[0]['name']} signed out of the finance workspace.", session[0]["name"], session[0]["workspaceId"])
    return {"ok": True}


@app.get("/api/users")
def list_users(request: Request) -> list[dict[str, Any]]:
    require_roles(request, "Workspace Administrator", "Approver", "Reviewer")
    with connect() as db:
        rows = db.execute("""SELECT u.id,u.email,u.display_name,m.role,m.department,
                                    (m.active AND u.active) AS active,m.created_at
                             FROM workspace_memberships m JOIN users u ON u.id=m.user_id
                             WHERE m.workspace_id=? ORDER BY lower(u.display_name)""", (request.state.user["workspaceId"],)).fetchall()
    return [{"id": row["id"], "email": row["email"], "name": row["display_name"], "role": row["role"], "department": row["department"], "active": bool(row["active"]), "createdAt": row["created_at"]} for row in rows]


@app.post("/api/users", status_code=201)
def create_user(body: UserCreate, request: Request) -> dict[str, Any]:
    require_roles(request, "Workspace Administrator")
    if body.role not in WORKFLOW_ROLES:
        raise HTTPException(422, "Select a supported workspace role.")
    salt = secrets.token_bytes(16).hex()
    user_id = f"USR-{uuid.uuid4().hex[:12].upper()}"
    created_at = now_iso()
    with LOCK, connect() as db:
        try:
            db.execute("INSERT INTO users(id,email,display_name,role,password_salt,password_hash,created_at,workspace_id,department,active) VALUES(?,?,?,?,?,?,?,?,?,1)",
                       (user_id, body.email, body.name.strip(), body.role, salt, password_digest(body.password, salt), created_at, request.state.user["workspaceId"], "Finance"))
            db.execute("INSERT INTO workspace_memberships(user_id,workspace_id,role,department,active,created_at) VALUES(?,?,?,?,1,?)",
                       (user_id, request.state.user["workspaceId"], body.role, "Finance", created_at))
            db.commit()
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, "An account with this email already exists.") from exc
    append_audit("SYSTEM", "Workspace account created", f"{body.name.strip()} · {body.role} · {body.email}", actor_name(request), request.state.user["workspaceId"])
    return {"id": user_id, "name": body.name.strip(), "email": body.email, "role": body.role, "department": "Finance", "active": True, "createdAt": created_at}


@app.post("/api/workspaces/members", status_code=201)
def add_workspace_member(body: WorkspaceMemberCreate, request: Request) -> dict[str, Any]:
    require_roles(request, "Workspace Administrator")
    if body.role not in WORKFLOW_ROLES:
        raise HTTPException(422, "Select a supported workspace role.")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        account = db.execute("SELECT id,email,display_name,department,active FROM users WHERE email=?", (body.email,)).fetchone()
        if account is None or not account["active"]:
            raise HTTPException(404, "No active TrustChain account was found for that email.")
        created_at = now_iso()
        try:
            db.execute("INSERT INTO workspace_memberships(user_id,workspace_id,role,department,active,created_at) VALUES(?,?,?,?,1,?)",
                       (account["id"], workspace_id, body.role, account["department"], created_at))
            db.commit()
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, "This account already has a membership in the current workspace. Re-enable or update its existing member record instead.") from exc
    append_audit("SYSTEM", "Existing account added to workspace", f"{account['display_name']} · {body.role} · {body.email}", actor_name(request), workspace_id)
    return {"id": account["id"], "name": account["display_name"], "email": account["email"], "role": body.role,
            "department": account["department"], "active": True, "createdAt": created_at}


@app.patch("/api/users/{user_id}")
def update_user(user_id: str, body: UserUpdate, request: Request) -> dict[str, Any]:
    require_roles(request, "Workspace Administrator")
    if body.role is not None and body.role not in WORKFLOW_ROLES:
        raise HTTPException(422, "Select a supported workspace role.")
    if user_id == request.state.user["id"] and body.active is False:
        raise HTTPException(409, "You cannot disable your own active session.")
    with LOCK, connect() as db:
        row = db.execute("SELECT m.user_id AS id,m.role,m.active,u.active AS account_active FROM workspace_memberships m JOIN users u ON u.id=m.user_id WHERE m.user_id=? AND m.workspace_id=?", (user_id, request.state.user["workspaceId"])).fetchone()
        if row is None:
            raise HTTPException(404, "Workspace account not found.")
        role = body.role if body.role is not None else row["role"]
        active = int(body.active if body.active is not None else row["active"])
        removes_active_admin = row["role"] == "Workspace Administrator" and row["active"] and (role != "Workspace Administrator" or not active)
        if removes_active_admin:
            remaining_admins = db.execute("SELECT COUNT(*) FROM workspace_memberships WHERE workspace_id=? AND role='Workspace Administrator' AND active=1 AND user_id<>?", (request.state.user["workspaceId"], user_id)).fetchone()[0]
            if remaining_admins == 0:
                raise HTTPException(409, "Add another active workspace administrator before removing the last one.")
        if body.active is True and not row["account_active"]:
            other_active_memberships = db.execute("SELECT COUNT(*) FROM workspace_memberships WHERE user_id=? AND active=1 AND workspace_id<>?", (user_id, request.state.user["workspaceId"])).fetchone()[0]
            if other_active_memberships:
                raise HTTPException(409, "This account is disabled at the identity level and still has memberships elsewhere. Ask an identity administrator to restore it.")
            db.execute("UPDATE users SET active=1 WHERE id=?", (user_id,))
        db.execute("UPDATE workspace_memberships SET role=?,active=? WHERE user_id=? AND workspace_id=?", (role, active, user_id, request.state.user["workspaceId"]))
        db.commit()
    append_audit("SYSTEM", "Workspace account updated", f"{user_id} · role {role} · {'active' if active else 'disabled'}", actor_name(request), request.state.user["workspaceId"])
    return {"id": user_id, "role": role, "active": bool(active)}


@app.get("/api/integrations/tokens")
def list_integration_tokens(request: Request) -> list[dict[str, Any]]:
    require_roles(request, "Workspace Administrator")
    with connect() as db:
        rows = db.execute("SELECT id,name,token_prefix,created_at,last_used_at,revoked_at FROM api_tokens WHERE workspace_id=? ORDER BY created_at DESC", (request.state.user["workspaceId"],)).fetchall()
    return [{"id": row["id"], "name": row["name"], "prefix": row["token_prefix"], "createdAt": row["created_at"], "lastUsedAt": row["last_used_at"], "revokedAt": row["revoked_at"]} for row in rows]


@app.post("/api/integrations/tokens", status_code=201)
def create_integration_token(body: IntegrationTokenCreate, request: Request) -> dict[str, Any]:
    require_roles(request, "Workspace Administrator")
    raw = "tc_live_" + secrets.token_urlsafe(36)
    token_id = f"TOK-{uuid.uuid4().hex[:12].upper()}"
    with LOCK, connect() as db:
        db.execute("INSERT INTO api_tokens(id,name,token_hash,token_prefix,workspace_id,created_by,created_at) VALUES(?,?,?,?,?,?,?)",
                   (token_id, body.name.strip(), hashlib.sha256(raw.encode()).hexdigest(), raw[:15], request.state.user["workspaceId"], request.state.user["id"], now_iso()))
        db.commit()
    append_audit("SYSTEM", "Integration credential created", f"{body.name.strip()} · token {token_id}; secret shown once.", actor_name(request), request.state.user["workspaceId"])
    return {"id": token_id, "name": body.name.strip(), "prefix": raw[:15], "token": raw, "createdAt": now_iso()}


@app.delete("/api/integrations/tokens/{token_id}")
def revoke_integration_token(token_id: str, request: Request) -> dict[str, bool]:
    require_roles(request, "Workspace Administrator")
    with LOCK, connect() as db:
        cursor = db.execute("UPDATE api_tokens SET revoked_at=? WHERE id=? AND workspace_id=? AND revoked_at IS NULL", (now_iso(), token_id, request.state.user["workspaceId"]))
        if not cursor.rowcount:
            raise HTTPException(404, "Active integration token not found.")
        db.commit()
    append_audit("SYSTEM", "Integration credential revoked", f"Token {token_id} revoked.", actor_name(request), request.state.user["workspaceId"])
    return {"ok": True}


@app.get("/api/webhooks")
def list_webhooks(request: Request) -> list[dict[str, Any]]:
    require_roles(request, "Workspace Administrator")
    with connect() as db:
        rows = db.execute("SELECT w.id,w.name,w.url,w.events_json,w.created_by,w.created_at,w.active,u.display_name AS creator,(SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id=w.id) AS delivery_count,(SELECT COUNT(*) FROM webhook_deliveries d WHERE d.webhook_id=w.id AND d.status='FAILED') AS failed_count FROM webhooks w LEFT JOIN users u ON u.id=w.created_by WHERE w.workspace_id=? ORDER BY w.created_at DESC", (request.state.user["workspaceId"],)).fetchall()
    return [{"id": row["id"], "name": row["name"], "url": row["url"], "events": json.loads(row["events_json"]), "createdBy": row["creator"] or row["created_by"], "createdAt": row["created_at"], "active": bool(row["active"]), "deliveryCount": row["delivery_count"], "failedCount": row["failed_count"]} for row in rows]


@app.post("/api/webhooks", status_code=201)
def create_webhook(body: WebhookCreate, request: Request) -> dict[str, Any]:
    require_roles(request, "Workspace Administrator")
    parsed = urlparse(body.url.strip())
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise HTTPException(422, "Webhook destinations must be HTTPS URLs without credentials or fragments.")
    try:
        _ = parsed.port
    except ValueError as exc:
        raise HTTPException(422, "Webhook destination port is invalid.") from exc
    hook_id = f"WH-{uuid.uuid4().hex[:12].upper()}"
    secret = "whsec_" + secrets.token_urlsafe(32)
    with LOCK, connect() as db:
        db.execute("INSERT INTO webhooks(id,name,url,signing_secret,events_json,workspace_id,created_by,created_at,active) VALUES(?,?,?,?,?,?,?,?,1)",
                   (hook_id, body.name.strip(), body.url.strip(), secret, canonical(body.events), request.state.user["workspaceId"], request.state.user["id"], now_iso()))
        db.commit()
    append_audit("SYSTEM", "Outbound webhook created", f"{body.name.strip()} · {hook_id} · events: {', '.join(body.events)}. Signing secret shown once.", actor_name(request), request.state.user["workspaceId"])
    return {"id": hook_id, "name": body.name.strip(), "url": body.url.strip(), "events": body.events, "secret": secret, "createdAt": now_iso(), "active": True}


@app.delete("/api/webhooks/{webhook_id}")
def disable_webhook(webhook_id: str, request: Request) -> dict[str, bool]:
    require_roles(request, "Workspace Administrator")
    with LOCK, connect() as db:
        cursor = db.execute("UPDATE webhooks SET active=0 WHERE id=? AND workspace_id=? AND active=1", (webhook_id, request.state.user["workspaceId"]))
        if not cursor.rowcount:
            raise HTTPException(404, "Active webhook not found.")
        db.commit()
    append_audit("SYSTEM", "Outbound webhook disabled", f"Webhook {webhook_id} disabled.", actor_name(request), request.state.user["workspaceId"])
    return {"ok": True}


@app.get("/api/webhooks/deliveries")
def list_webhook_deliveries(request: Request, limit: int = 200) -> list[dict[str, Any]]:
    require_roles(request, "Workspace Administrator")
    limit = max(1, min(limit, 1000))
    with connect() as db:
        rows = db.execute("SELECT d.id,d.webhook_id,w.name AS webhook_name,d.event_sequence,d.event_type,d.status,d.attempts,d.response_code,d.error,d.created_at,d.updated_at FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id WHERE d.workspace_id=? ORDER BY d.created_at DESC LIMIT ?", (request.state.user["workspaceId"], limit)).fetchall()
    return [{"id": row["id"], "webhookId": row["webhook_id"], "webhookName": row["webhook_name"], "eventSequence": row["event_sequence"], "eventType": row["event_type"], "status": row["status"], "attempts": row["attempts"], "responseCode": row["response_code"], "error": row["error"], "createdAt": row["created_at"], "updatedAt": row["updated_at"]} for row in rows]


@app.post("/api/webhooks/deliveries/{delivery_id}/retry")
def retry_webhook_delivery(delivery_id: str, request: Request) -> dict[str, Any]:
    require_roles(request, "Workspace Administrator")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        row = db.execute("SELECT d.status,w.active FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id WHERE d.id=? AND d.workspace_id=?", (delivery_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Webhook delivery not found.")
        if row["status"] not in {"FAILED", "QUEUED"} or not row["active"]:
            raise HTTPException(409, "Only a failed delivery for an active webhook can be retried.")
        db.execute("UPDATE webhook_deliveries SET status='QUEUED',error='',updated_at=? WHERE id=?", (now_iso(), delivery_id))
        db.commit()
    WEBHOOK_POOL.submit(deliver_webhook, delivery_id)
    return {"id": delivery_id, "status": "QUEUED"}


@app.get("/api/cases")
def list_cases(request: Request, search: str = "", decision: str = "", status: str = "", assigned_to: str = "", include_archived: bool = False) -> list[dict[str, Any]]:
    with LOCK, connect() as db:
        query = "SELECT * FROM cases WHERE workspace_id=?"
        params: list[Any] = [request.state.user["workspaceId"]]
        if request.state.user.get("role") == "Submitter":
            scope, scope_params = submitter_case_scope(request)
            query += f" AND {scope}"
            params.extend(scope_params)
        if not include_archived:
            query += " AND is_archived=0"
        if decision:
            query += " AND decision=?"
            params.append(decision.upper())
        if status:
            query += " AND status=?"
            params.append(status.upper())
        if assigned_to:
            query += " AND assigned_to=?"
            params.append(assigned_to)
        if search.strip():
            term = f"%{search.strip().casefold()}%"
            query += " AND (lower(employee) LIKE ? OR lower(id) LIKE ? OR lower(vendor) LIKE ? OR lower(category) LIKE ?)"
            params.extend([term] * 4)
        rows = db.execute(query + " ORDER BY submitted_at DESC,id DESC", params).fetchall()
        return [decode_case(row, db) for row in rows]


@app.post("/api/cases", status_code=201)
def create_case(body: CaseCreate, request: Request) -> dict[str, Any]:
    require_roles(request, "Submitter", "Reviewer")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        top = db.execute("SELECT MAX(CAST(substr(id,4) AS INTEGER)) FROM cases WHERE workspace_id=?", (workspace_id,)).fetchone()[0] or 10482
        case_id = f"TC-{int(top) + 1}"
        try:
            insert_case(db, case_id=case_id, employee=body.employee, department=body.department or "Operations",
                        category=body.category or "Other", claimed=body.claimed, invoice_amount=body.invoiceAmount,
                        invoice_no=body.invoiceNo, vendor=body.vendor, transaction_date=body.transactionDate.isoformat(),
                        duplicate_flag=body.duplicateFlag, workspace_id=workspace_id, created_by=request.state.user["id"],
                        status="SUBMITTED" if body.submit else "DRAFT")
            db.commit()
        except HTTPException:
            raise
        except sqlite3.IntegrityError as exc:
            db.rollback()
            raise HTTPException(409, f"Could not create this case: {exc}") from exc
    append_audit(case_id, "Case created", f"{body.employee} {('submitted' if body.submit else 'saved')} a {body.category} claim for {money(body.claimed)}.", actor_name(request), workspace_id)
    if not body.submit:
        return get_case(case_id, workspace_id=workspace_id)
    result = analyze_case(case_id, actor=f"Decision engine · requested by {actor_name(request)}", workspace_id=workspace_id)
    for filename in body.supportingFiles:
        append_audit(case_id, "Source filename registered", f"{filename} was listed on the request; no file contents were supplied.", actor_name(request), workspace_id)
    return result


@app.post("/api/integrations/cases", status_code=201)
def ingest_integration_case(body: IntegrationCase, request: Request) -> dict[str, Any]:
    require_roles(request, "Submitter")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        prior = db.execute("SELECT i.case_id,c.created_by FROM case_integrations i JOIN cases c ON c.id=i.case_id WHERE i.workspace_id=? AND i.external_id=?", (workspace_id, body.external_id)).fetchone()
        if prior:
            if prior["created_by"] not in {request.state.user["id"], request.state.user["name"]}:
                raise HTTPException(404, "Case not found.")
            result = get_case(prior["case_id"], workspace_id=workspace_id)
            result["idempotentReplay"] = True
            return result
        top = db.execute("SELECT MAX(CAST(substr(id,4) AS INTEGER)) FROM cases WHERE workspace_id=?", (workspace_id,)).fetchone()[0] or 10482
        case_id = f"TC-{int(top) + 1}"
        insert_case(db, case_id=case_id, employee=body.employee.strip(), department=body.department or "Operations",
                    category=body.category or "Other", claimed=body.claimed, invoice_amount=body.invoiceAmount,
                    invoice_no=body.invoiceNo, vendor=body.vendor, transaction_date=body.transactionDate.isoformat(),
                    workspace_id=workspace_id, created_by=request.state.user["id"], status="SUBMITTED")
        db.execute("INSERT INTO case_integrations(workspace_id,external_id,case_id,created_at) VALUES(?,?,?,?)", (workspace_id, body.external_id, case_id, now_iso()))
        db.commit()
    append_audit(case_id, "Integration case ingested", f"External reference {body.external_id} · {body.employee} · {money(body.claimed)}.", actor_name(request), workspace_id)
    result = analyze_case(case_id, actor=f"Decision engine · integration {actor_name(request)}", workspace_id=workspace_id)
    result["idempotentReplay"] = False
    return result


@app.get("/api/cases/{case_id}")
def case_detail(case_id: str, request: Request) -> dict[str, Any]:
    ensure_case_access(request, case_id)
    return get_case(case_id, workspace_id=request.state.user["workspaceId"])


@app.post("/api/cases/{case_id}/submit")
def submit_case(case_id: str, request: Request) -> dict[str, Any]:
    require_roles(request, "Submitter", "Reviewer")
    ensure_case_access(request, case_id, write=True)
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        row = db.execute("SELECT status,created_by FROM cases WHERE id=? AND workspace_id=? AND is_archived=0", (case_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Case not found.")
        if row["status"] != "DRAFT":
            raise HTTPException(409, "Only a draft case can be submitted.")
        if request.state.user["role"] == "Submitter" and row["created_by"] != request.state.user["id"]:
            raise HTTPException(403, "Submitters can only submit their own drafts.")
        db.execute("UPDATE cases SET status='SUBMITTED',updated_at=? WHERE id=?", (now_iso(), case_id))
        db.commit()
    append_audit(case_id, "Case submitted", "Draft submitted for evidence and policy analysis.", actor_name(request), workspace_id)
    return analyze_case(case_id, actor=f"Decision engine · requested by {actor_name(request)}", workspace_id=workspace_id)


@app.patch("/api/cases/{case_id}/assignment")
def assign_case(case_id: str, body: CaseAssignment, request: Request) -> dict[str, Any]:
    require_roles(request, "Reviewer", "Approver")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        case = db.execute("SELECT assigned_to,due_at,priority FROM cases WHERE id=? AND workspace_id=? AND is_archived=0", (case_id, workspace_id)).fetchone()
        if case is None:
            raise HTTPException(404, "Case not found.")
        if body.assigned_to:
            reviewer = db.execute("SELECT u.id,u.display_name,m.role FROM users u JOIN workspace_memberships m ON m.user_id=u.id WHERE u.id=? AND m.workspace_id=? AND u.active=1 AND m.active=1", (body.assigned_to, workspace_id)).fetchone()
            if reviewer is None or reviewer["role"] not in {"Reviewer", "Approver", "Workspace Administrator"}:
                raise HTTPException(422, "Assign this case to an active reviewer or approver in your workspace.")
        due = body.due_at.isoformat() if body.due_at else None
        db.execute("UPDATE cases SET assigned_to=?,due_at=?,priority=?,updated_at=? WHERE id=?", (body.assigned_to, due, body.priority, now_iso(), case_id))
        previous = f"{case['assigned_to'] or 'Unassigned'} · {case['due_at'] or 'No due date'} · {case['priority']}"
        next_value = f"{body.assigned_to or 'Unassigned'} · {due or 'No due date'} · {body.priority}"
        db.execute("INSERT INTO case_action_history(id,case_id,action,previous_value,new_value,reason,actor,created_at) VALUES(?,?,?,?,?,?,?,?)",
                   (f"ACT-{uuid.uuid4().hex[:12].upper()}", case_id, "ASSIGNMENT_UPDATED", previous, next_value, "Queue assignment updated", actor_name(request), now_iso()))
        db.commit()
    append_audit(case_id, "Case assignment updated", next_value, actor_name(request), workspace_id)
    return get_case(case_id, workspace_id=workspace_id)


@app.post("/api/cases/{case_id}/close")
def close_case(case_id: str, body: StatusChange, request: Request) -> dict[str, Any]:
    require_roles(request, "Reviewer", "Approver")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        row = db.execute("SELECT status,resolved FROM cases WHERE id=? AND workspace_id=? AND is_archived=0", (case_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Case not found.")
        if not row["resolved"]:
            raise HTTPException(409, "Record and approve a final outcome before closing the case.")
        db.execute("UPDATE cases SET status='CLOSED',updated_at=? WHERE id=?", (now_iso(), case_id))
        db.execute("INSERT INTO case_action_history(id,case_id,action,previous_value,new_value,reason,actor,created_at) VALUES(?,?,?,?,?,?,?,?)",
                   (f"ACT-{uuid.uuid4().hex[:12].upper()}", case_id, "CLOSED", row["status"], "CLOSED", body.reason, actor_name(request), now_iso()))
        db.commit()
    append_audit(case_id, "Case closed", body.reason, actor_name(request), workspace_id)
    return get_case(case_id, workspace_id=workspace_id)


@app.post("/api/cases/{case_id}/reopen")
def reopen_case(case_id: str, body: StatusChange, request: Request) -> dict[str, Any]:
    require_roles(request, "Reviewer", "Approver")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        row = db.execute("SELECT status FROM cases WHERE id=? AND workspace_id=? AND is_archived=0", (case_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Case not found.")
        if row["status"] not in {"REVIEWED", "CLOSED"}:
            raise HTTPException(409, "Only a reviewed or closed case can be reopened.")
        db.execute("UPDATE cases SET status='REOPENED',resolved=0,reopened_reason=?,updated_at=? WHERE id=?", (body.reason, now_iso(), case_id))
        db.execute("INSERT INTO case_action_history(id,case_id,action,previous_value,new_value,reason,actor,created_at) VALUES(?,?,?,?,?,?,?,?)",
                   (f"ACT-{uuid.uuid4().hex[:12].upper()}", case_id, "REOPENED", row["status"], "REOPENED", body.reason, actor_name(request), now_iso()))
        db.commit()
    append_audit(case_id, "Case reopened", body.reason, actor_name(request), workspace_id)
    return get_case(case_id, workspace_id=workspace_id)


@app.get("/api/notifications")
def notifications(request: Request) -> list[dict[str, Any]]:
    workspace_id = request.state.user["workspaceId"]
    user_id = request.state.user["id"]
    can_approve = request.state.user["role"] in {"Approver", "Workspace Administrator"}
    with connect() as db:
        if can_approve:
            rows = db.execute("SELECT id,employee,category,status,priority,due_at FROM cases WHERE workspace_id=? AND is_archived=0 AND ((assigned_to=? AND resolved=0 AND status NOT IN ('CLOSED','REVIEWED')) OR status='PENDING_APPROVAL') ORDER BY CASE priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END,due_at", (workspace_id, user_id)).fetchall()
        else:
            rows = db.execute("SELECT id,employee,category,status,priority,due_at FROM cases WHERE workspace_id=? AND is_archived=0 AND assigned_to=? AND resolved=0 AND status NOT IN ('CLOSED','REVIEWED') ORDER BY CASE priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END,due_at", (workspace_id, user_id)).fetchall()
    current = datetime.now(timezone.utc)
    return [{"caseId": row["id"], "title": f"{row['status'].replace('_',' ').title()} · {row['employee']}", "detail": f"{row['category']} · {row['priority']} priority", "dueAt": row["due_at"], "overdue": bool(row["due_at"] and datetime.fromisoformat(row["due_at"]).replace(tzinfo=timezone.utc) < current)} for row in rows]


@app.get("/api/reviews/pending")
def pending_reviews(request: Request) -> list[dict[str, Any]]:
    require_roles(request, "Approver")
    with connect() as db:
        rows = db.execute("SELECT f.id,f.case_id,f.actual_outcome,f.recommendation_correct,f.notes,f.reviewer,f.reviewer_id,f.created_at,c.employee,c.category,c.claimed,c.decision,c.confidence FROM feedback f JOIN cases c ON c.id=f.case_id WHERE c.workspace_id=? AND f.approval_status='PENDING_APPROVAL' ORDER BY f.created_at", (request.state.user["workspaceId"],)).fetchall()
    return [{"id": row["id"], "caseId": row["case_id"], "employee": row["employee"], "category": row["category"], "claimed": row["claimed"], "engineDecision": row["decision"], "actualOutcome": row["actual_outcome"], "confidence": row["confidence"], "recommendationCorrect": bool(row["recommendation_correct"]), "notes": row["notes"], "reviewer": row["reviewer"], "reviewerId": row["reviewer_id"], "createdAt": row["created_at"]} for row in rows]


@app.post("/api/reviews/{feedback_id}/decision")
def decide_override(feedback_id: str, body: ApprovalAction, request: Request) -> dict[str, Any]:
    require_roles(request, "Approver")
    workspace_id = request.state.user["workspaceId"]
    approver = actor_name(request)
    with LOCK, connect() as db:
        row = db.execute("SELECT f.*,c.status FROM feedback f JOIN cases c ON c.id=f.case_id WHERE f.id=? AND c.workspace_id=?", (feedback_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Pending review not found.")
        if row["approval_status"] != "PENDING_APPROVAL":
            raise HTTPException(409, "This override has already been decided.")
        if row["reviewer_id"] == request.state.user["id"]:
            raise HTTPException(409, "A different authorized person must approve this reviewer override.")
        approved = body.action == "APPROVE"
        approval_status = "APPROVED" if approved else "REJECTED"
        db.execute("UPDATE feedback SET approval_status=?,approved_by=?,approval_note=? WHERE id=?", (approval_status, approver, body.reason, feedback_id))
        if approved:
            db.execute("UPDATE cases SET resolved=1,final_outcome=?,recommendation_correct=?,review_status='APPROVED',status='REVIEWED',updated_at=? WHERE id=?",
                       (row["actual_outcome"], row["recommendation_correct"], now_iso(), row["case_id"]))
        else:
            db.execute("UPDATE cases SET resolved=0,review_status='REJECTED',status='NEEDS_REVIEW',updated_at=? WHERE id=?", (now_iso(), row["case_id"]))
        db.commit()
    append_audit(row["case_id"], f"Reviewer override {approval_status.casefold()}", f"{body.reason} · reviewer {row['reviewer']} · approver {approver}", approver, workspace_id)
    return get_case(row["case_id"], workspace_id=workspace_id)


@app.post("/api/cases/{case_id}/analyze")
def reanalyze_case(case_id: str, request: Request) -> dict[str, Any]:
    require_roles(request, "Reviewer", "Approver")
    workspace_id = request.state.user["workspaceId"]
    current = get_case(case_id, workspace_id=workspace_id)
    if current["status"] in {"CLOSED", "REVIEWED", "PENDING_APPROVAL", "DRAFT"} or current["resolved"]:
        raise HTTPException(409, "Only an open, submitted case can be re-analyzed. Reopen a reviewed case with a reason first.")
    append_audit(case_id, "Analysis requested", "Reviewer requested a fresh evidence and policy evaluation.", actor_name(request), workspace_id)
    return analyze_case(case_id, actor=f"Decision engine · {actor_name(request)}", workspace_id=workspace_id)


@app.post("/api/cases/{case_id}/documents", status_code=201)
async def upload_document(case_id: str, request: Request, file: UploadFile = File(...)) -> dict[str, Any]:
    require_roles(request, "Submitter", "Reviewer")
    ensure_case_access(request, case_id, write=True)
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        case = db.execute("SELECT status,resolved FROM cases WHERE id=? AND workspace_id=? AND is_archived=0", (case_id, workspace_id)).fetchone()
        if case is None:
            raise HTTPException(404, "Case not found.")
        if case["status"] in {"CLOSED", "REVIEWED", "PENDING_APPROVAL"} or case["resolved"]:
            raise HTTPException(409, "Reopen this case with a reason before changing its evidence.")
    filename = Path(file.filename or "upload").name
    extension = Path(filename).suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise HTTPException(415, f"Unsupported file type {extension or '(none)'}. Supported: PDF, image, CSV, XLSX, JSON, and text.")
    contents = await file.read(MAX_UPLOAD_BYTES + 1)
    if not contents:
        raise HTTPException(400, "The uploaded file is empty.")
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "The maximum upload size is 15 MB per file.")
    signatures = {
        ".pdf": (b"%PDF-", "PDF"), ".png": (b"\x89PNG\r\n\x1a\n", "PNG"),
        ".jpg": (b"\xff\xd8\xff", "JPEG"), ".jpeg": (b"\xff\xd8\xff", "JPEG"),
        ".xlsx": (b"PK\x03\x04", "XLSX"),
    }
    if extension in signatures:
        signature, format_name = signatures[extension]
        if not contents.startswith(signature):
            raise HTTPException(415, f"File contents do not match the {format_name} extension.")
    file_hash = hashlib.sha256(contents).hexdigest()
    with connect() as db:
        existing = db.execute("SELECT id FROM documents WHERE case_id=? AND sha256=?", (case_id, file_hash)).fetchone()
    if existing:
        append_audit(case_id, "Duplicate upload ignored", f"{filename} matches document {existing['id']} by SHA-256; no duplicate was created.", actor_name(request), workspace_id)
        return get_case(case_id, workspace_id=workspace_id)
    stored_name = f"{file_hash}{extension}"
    destination = UPLOAD_DIR / stored_name
    if not destination.exists():
        destination.write_bytes(contents)
    processing_error = ""
    try:
        text, method, status, facts = parse_document(destination, filename, extension)
    except Exception as exc:
        text, method, status, facts = "", "processing failed", "PROCESSING_FAILED", {}
        processing_error = f"{type(exc).__name__}: {str(exc)[:240]}"
    if status == "OCR_UNAVAILABLE":
        status = "OCR_UNAVAILABLE · restart the app to install bundled OCR dependencies"
    doc_id = f"DOC-{uuid.uuid4().hex[:14].upper()}"
    mime_type = file.content_type or "application/octet-stream"
    with LOCK, connect() as db:
        db.execute(
            "INSERT INTO documents(id,case_id,filename,stored_name,mime_type,file_size,sha256,status,extraction_method,extracted_text,extracted_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (doc_id, case_id, filename, stored_name, mime_type, len(contents), file_hash, status, method, text[:1_000_000], canonical({"facts": facts}), now_iso()),
        )
        db.commit()
    append_audit(case_id, "Source document ingested", f"{filename} · {len(contents):,} bytes · SHA-256 {file_hash[:16]}… · {status}{(' · ' + processing_error) if processing_error else ''}.", actor_name(request), workspace_id)
    if processing_error:
        return get_case(case_id, workspace_id=workspace_id)
    if case["status"] == "DRAFT":
        return get_case(case_id, workspace_id=workspace_id)
    return analyze_case(case_id, actor=f"Evidence extraction · {actor_name(request)}", workspace_id=workspace_id)


@app.post("/api/documents/{document_id}/retry")
def retry_document(document_id: str, request: Request) -> dict[str, Any]:
    require_roles(request, "Reviewer", "Approver")
    workspace_id = request.state.user["workspaceId"]
    with connect() as db:
        row = db.execute("SELECT d.*,c.workspace_id,c.status AS case_status,c.resolved FROM documents d JOIN cases c ON c.id=d.case_id WHERE d.id=? AND c.workspace_id=?", (document_id, workspace_id)).fetchone()
    if row is None or not row["stored_name"]:
        raise HTTPException(404, "Document or original file not found.")
    if row["case_status"] in {"CLOSED", "REVIEWED", "PENDING_APPROVAL"} or row["resolved"]:
        raise HTTPException(409, "Reopen the case with a reason before reprocessing evidence.")
    path = UPLOAD_DIR / row["stored_name"]
    if not path.exists():
        raise HTTPException(410, "Stored file is missing; upload the original again.")
    extension = Path(row["filename"]).suffix.lower()
    try:
        text, method, status, facts = parse_document(path, row["filename"], extension)
    except Exception as exc:
        with connect() as db:
            db.execute("UPDATE documents SET status='PROCESSING_FAILED',extraction_method='processing failed' WHERE id=?", (document_id,)); db.commit()
        append_audit(row["case_id"], "Document processing retry failed", f"{row['filename']} · {type(exc).__name__}: {str(exc)[:240]}", actor_name(request), workspace_id)
        return get_case(row["case_id"], workspace_id=workspace_id)
    with connect() as db:
        db.execute("UPDATE documents SET status=?,extraction_method=?,extracted_text=?,extracted_json=? WHERE id=?",
                   (status, method, text[:1_000_000], canonical({"facts": facts}), document_id)); db.commit()
    append_audit(row["case_id"], "Document processing retry completed", f"{row['filename']} · {status}.", actor_name(request), workspace_id)
    if row["case_status"] == "DRAFT":
        return get_case(row["case_id"], workspace_id=workspace_id)
    return analyze_case(row["case_id"], actor=f"Evidence extraction · {actor_name(request)}", workspace_id=workspace_id)


@app.get("/api/documents/{document_id}")
def download_document(document_id: str, request: Request):
    from fastapi.responses import FileResponse
    with connect() as db:
        row = db.execute("SELECT d.*,c.id AS parent_case_id FROM documents d JOIN cases c ON c.id=d.case_id WHERE d.id=? AND c.workspace_id=?", (document_id, request.state.user["workspaceId"])).fetchone()
    if row is None or not row["stored_name"]:
        raise HTTPException(404, "Original document is not available for this sample fixture.")
    ensure_case_access(request, row["parent_case_id"])
    path = UPLOAD_DIR / row["stored_name"]
    if not path.exists():
        raise HTTPException(410, "Stored file is missing from local storage.")
    return FileResponse(path, media_type=row["mime_type"], filename=row["filename"])


@app.post("/api/evidence/{evidence_id}/correction")
def correct_evidence(evidence_id: str, body: EvidenceCorrection, request: Request) -> dict[str, Any]:
    require_roles(request, "Reviewer", "Approver")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        row = db.execute("SELECT e.*,c.status,c.resolved FROM evidence e JOIN cases c ON c.id=e.case_id WHERE e.id=? AND c.workspace_id=? AND c.is_archived=0", (evidence_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Evidence fact not found.")
        if row["status"] in {"CLOSED", "REVIEWED", "PENDING_APPROVAL"} or row["resolved"]:
            raise HTTPException(409, "Reopen the case with a reason before correcting evidence.")
        field = row["field"]
        if field in {"invoice_amount", "declared_invoice_amount", "claim_amount"}:
            try:
                numeric = float(body.value.replace(",", "").replace("₹", "").strip())
                if numeric < 0 or numeric > 10_000_000:
                    raise ValueError()
            except ValueError as exc:
                raise HTTPException(422, "Amount corrections must be a non-negative number below ₹10,000,000.") from exc
            value = str(numeric)
        elif field in {"invoice_date"}:
            try:
                value = date.fromisoformat(body.value.strip()).isoformat()
            except ValueError as exc:
                raise HTTPException(422, "Date corrections must use YYYY-MM-DD.") from exc
        else:
            value = body.value.strip()
        latest = db.execute("SELECT corrected_value FROM evidence_corrections WHERE evidence_id=? ORDER BY created_at DESC LIMIT 1", (evidence_id,)).fetchone()
        original_value = latest["corrected_value"] if latest else row["value"]
        db.execute("INSERT INTO evidence_corrections(id,case_id,evidence_id,original_value,corrected_value,reason,corrected_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
                   (f"COR-{uuid.uuid4().hex[:14].upper()}", row["case_id"], evidence_id, original_value, value, body.reason.strip(), actor_name(request), now_iso()))
        db.commit()
    append_audit(row["case_id"], "Evidence correction recorded", f"{field}: {original_value} → {value}. Reason: {body.reason.strip()}", actor_name(request), workspace_id)
    result = analyze_case(row["case_id"], actor=f"Decision engine · corrected evidence by {actor_name(request)}", workspace_id=workspace_id)
    append_audit(row["case_id"], "Decision confidence recalculated", f"Recomputed after human correction to evidence {evidence_id}.", actor_name(request), workspace_id)
    return result


@app.post("/api/cases/{case_id}/outcomes", status_code=201)
def record_outcome(case_id: str, body: ReviewCreate, request: Request) -> dict[str, Any]:
    require_roles(request, "Reviewer", "Approver")
    workspace_id = request.state.user["workspaceId"]
    reviewer = actor_name(request)
    with LOCK, connect() as db:
        row = db.execute("SELECT * FROM cases WHERE id=? AND workspace_id=? AND is_archived=0", (case_id, workspace_id)).fetchone()
        if row is None:
            raise HTTPException(404, "Case not found.")
        if row["status"] in {"CLOSED", "PENDING_APPROVAL"}:
            raise HTTPException(409, "This case is closed or already awaiting independent approval.")
        if row["resolved"]:
            raise HTTPException(409, "Reopen this case with a reason before changing its outcome.")
        if not body.recommendation_correct and not body.error_attribution:
            raise HTTPException(422, "Choose an error attribution when the recommendation was incorrect.")
        latest = db.execute("SELECT id,decision,confidence FROM decision_records WHERE case_id=? ORDER BY version DESC LIMIT 1", (case_id,)).fetchone()
        if latest is None:
            raise HTTPException(409, "Analyze the case before recording an outcome.")
        engine_decision = str(latest["decision"])
        binary_override = engine_decision in {"APPROVE", "REJECT"} and body.outcome != engine_decision
        if engine_decision in {"APPROVE", "REJECT"} and body.recommendation_correct != (not binary_override):
            raise HTTPException(422, "Correctness must match the recorded recommendation and actual outcome.")
        needs_approval = binary_override or not body.recommendation_correct
        feedback_id = f"FB-{uuid.uuid4().hex[:14].upper()}"
        created = now_iso()
        db.execute(
            "INSERT INTO feedback(id,case_id,decision_record_id,engine_decision,confidence_before,actual_outcome,recommendation_correct,error_attribution,notes,reviewer,created_at,approval_status,reviewer_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (feedback_id, case_id, latest["id"], engine_decision, latest["confidence"], body.outcome,
             int(body.recommendation_correct), body.error_attribution, body.notes, reviewer, created,
             "PENDING_APPROVAL" if needs_approval else "APPROVED", request.state.user["id"]),
        )
        if needs_approval:
            db.execute("UPDATE cases SET status='PENDING_APPROVAL',review_status='PENDING_APPROVAL',updated_at=? WHERE id=?", (created, case_id))
        else:
            db.execute("UPDATE cases SET resolved=1,final_outcome=?,recommendation_correct=?,status='REVIEWED',review_status='APPROVED',updated_at=? WHERE id=?",
                       (body.outcome, int(body.recommendation_correct), created, case_id))
        db.commit()
    status = "submitted for independent approval" if needs_approval else "confirmed"
    append_audit(case_id, "Human decision recorded", f"{body.outcome} recorded by {reviewer}; {status}.", reviewer, workspace_id)
    accuracy_text = "recommendation confirmed" if body.recommendation_correct else f"recommendation error attributed to {body.error_attribution}"
    append_audit(case_id, "Outcome feedback recorded", f"Actual outcome {body.outcome}; {accuracy_text}; approval={'pending' if needs_approval else 'not required'}.", reviewer, workspace_id)
    if not needs_approval:
        append_audit(case_id, "Outcome approved", f"Actual outcome {body.outcome} accepted without additional sign-off.", reviewer, workspace_id)
    return get_case(case_id, workspace_id=workspace_id)


@app.get("/api/cases/{case_id}/trace")
def decision_trace(case_id: str, request: Request) -> dict[str, Any]:
    ensure_case_access(request, case_id)
    result = get_case(case_id, workspace_id=request.state.user["workspaceId"])
    if not result["decisionTrace"]:
        raise HTTPException(404, "No decision trace found for this case.")
    return result["decisionTrace"]


@app.get("/api/cases/{case_id}/graph")
def evidence_graph(case_id: str, request: Request) -> dict[str, Any]:
    ensure_case_access(request, case_id)
    case = get_case(case_id, workspace_id=request.state.user["workspaceId"])
    nodes = [{"id": case["id"], "type": "case", "label": case["id"], "detail": f"{case['employee']} · {case['category']}"}]
    edges: list[dict[str, Any]] = []
    nodes.append({"id": f"CLAIM-{case_id}", "type": "claim", "label": money(case["claimed"]), "detail": "Amount requested"})
    edges.append({"source": case["id"], "target": f"CLAIM-{case_id}", "relation": "ASSERTS"})
    for evidence in case["evidence"]:
        nodes.append({"id": evidence["id"], "type": "evidence", "label": evidence["field"].replace("_", " "), "detail": evidence["value"], "source": evidence["sourceName"], "page": evidence["page"], "confidence": evidence["confidence"]})
        edges.append({"source": case["id"], "target": evidence["id"], "relation": "SUPPORTED_BY"})
        if evidence["sourceDocumentId"]:
            if not any(node["id"] == evidence["sourceDocumentId"] for node in nodes):
                nodes.append({"id": evidence["sourceDocumentId"], "type": "document", "label": evidence["sourceName"], "detail": "Uploaded source document"})
            edges.append({"source": evidence["sourceDocumentId"], "target": evidence["id"], "relation": "EXTRACTS"})
    policy_id = case["policyId"] or f"POLICY-{case['category']}"
    nodes.append({"id": policy_id, "type": "policy", "label": case["policyVersion"] or "No policy", "detail": f"Maximum {money(case['policyLimit'])}"})
    edges.append({"source": case["id"], "target": policy_id, "relation": "GOVERNED_BY"})
    for conflict in case["conflicts"]:
        nodes.append({"id": conflict["id"], "type": "conflict", "label": conflict["title"], "detail": conflict["severity"]})
        for evidence_id in conflict["evidenceIds"]:
            if any(node["id"] == evidence_id for node in nodes):
                edges.append({"source": evidence_id, "target": conflict["id"], "relation": "CONTRADICTS"})
        edges.append({"source": conflict["id"], "target": case["id"], "relation": "INFORMS"})
    trace = case["decisionTrace"] or {}
    nodes.append({"id": trace.get("trace_id", f"DECISION-{case_id}"), "type": "decision", "label": case["decision"], "detail": f"{case['confidence']}% confidence"})
    edges.append({"source": case["id"], "target": trace.get("trace_id", f"DECISION-{case_id}"), "relation": "PRODUCES"})
    for outcome in case["outcomes"]:
        detail = f"{outcome['approvalStatus'].replace('_',' ').title()} · recommendation {'correct' if outcome['recommendationCorrect'] else 'incorrect'}"
        nodes.append({"id": outcome["id"], "type": "outcome", "label": outcome["actualOutcome"], "detail": detail})
        edges.append({"source": trace.get("trace_id", f"DECISION-{case_id}"), "target": outcome["id"], "relation": "EVALUATED_BY"})
    return {"caseId": case_id, "nodes": nodes, "edges": edges, "nodeCount": len(nodes), "edgeCount": len(edges)}


@app.get("/api/audit")
def audit_events(request: Request, case_id: str | None = None, limit: int = 500) -> list[dict[str, Any]]:
    limit = max(1, min(limit, 5000))
    workspace_id = request.state.user["workspaceId"]
    with connect() as db:
        if case_id:
            ensure_case_access(request, case_id)
            rows = db.execute("SELECT * FROM audit_events WHERE workspace_id=? AND case_id=? ORDER BY sequence DESC LIMIT ?", (workspace_id, case_id, limit)).fetchall()
        elif request.state.user.get("role") == "Submitter":
            scope, scope_params = submitter_case_scope(request, "c")
            rows = db.execute(f"SELECT a.* FROM audit_events a JOIN cases c ON c.id=a.case_id WHERE a.workspace_id=? AND {scope} ORDER BY a.sequence DESC LIMIT ?",
                              [workspace_id, *scope_params, limit]).fetchall()
        else:
            rows = db.execute("SELECT * FROM audit_events WHERE workspace_id=? ORDER BY sequence DESC LIMIT ?", (workspace_id, limit)).fetchall()
    return [{"sequence": row["sequence"], "caseId": row["case_id"], "event": row["event"], "actor": row["actor"],
             "detail": row["detail"], "timestamp": row["occurred_at"], "previousHash": row["previous_hash"], "hash": row["event_hash"]}
            for row in reversed(rows)]


@app.get("/api/audit/verify")
def verify_audit(request: Request) -> dict[str, Any]:
    workspace_id = request.state.user["workspaceId"]
    with connect() as db:
        rows = db.execute("SELECT * FROM audit_events WHERE workspace_id=? ORDER BY sequence", (workspace_id,)).fetchall()
    previous_hash = "GENESIS"
    failed_sequence = None
    for row in rows:
        try:
            payload = json.loads(row["payload_json"])
        except (TypeError, json.JSONDecodeError):
            failed_sequence = row["sequence"]
            break
        calculated = hashlib.sha256(f"{previous_hash}|{canonical(payload)}".encode("utf-8")).hexdigest()
        if row["previous_hash"] != previous_hash or row["event_hash"] != calculated:
            failed_sequence = row["sequence"]
            break
        previous_hash = row["event_hash"]
    return {"valid": failed_sequence is None, "eventsChecked": len(rows), "firstInvalidSequence": failed_sequence,
            "headHash": previous_hash, "verifiedAt": now_iso(), "storage": "local SQLite hash-linked ledger"}


@app.get("/api/policies")
def list_policies(request: Request, history: bool = False) -> list[dict[str, Any]]:
    workspace_id = request.state.user["workspaceId"]
    with connect() as db:
        where = "WHERE p.workspace_id=?" if history else "WHERE p.workspace_id=? AND ((p.approval_status='APPROVED' AND p.effective_from<=? AND (p.effective_to IS NULL OR p.effective_to>=?)) OR p.approval_status IN ('DRAFT','PENDING_APPROVAL'))"
        today = date.today().isoformat()
        params = (workspace_id,) if history else (workspace_id, today, today)
        rows = db.execute(f"SELECT p.*,author.display_name AS authored_name,approver.display_name AS approved_name FROM policies p LEFT JOIN users author ON author.id=p.authored_by LEFT JOIN users approver ON approver.id=p.approved_by {where} ORDER BY p.category,p.effective_from DESC,p.version DESC", params).fetchall()
    return [{"id": row["id"], "key": row["policy_key"], "name": row["name"], "category": row["category"],
             "version": row["version"], "maxAmount": row["max_amount"], "requiresInvoice": bool(row["requires_invoice"]),
             "effectiveFrom": row["effective_from"], "effectiveTo": row["effective_to"], "status": row["approval_status"], "note": row["note"],
             "authoredBy": row["authored_name"] or row["authored_by"], "authoredById": row["authored_by"], "approvedBy": row["approved_name"] or row["approved_by"], "testedAt": row["tested_at"]} for row in rows]


@app.patch("/api/policies/{policy_id}")
def update_policy(policy_id: str, body: PolicyDraft, request: Request) -> dict[str, Any]:
    require_roles(request, "Policy Administrator")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        old = db.execute("SELECT * FROM policies WHERE id=? AND workspace_id=? AND approval_status='APPROVED' AND effective_to IS NULL", (policy_id, workspace_id)).fetchone()
        if old is None:
            raise HTTPException(404, "Active policy version not found.")
        effective = body.effective_from.isoformat()
        if effective <= old["effective_from"]:
            raise HTTPException(422, "A new policy version must start after the current version begins.")
        version = db.execute("SELECT COALESCE(MAX(version),0)+1 FROM policies WHERE workspace_id=? AND policy_key=?", (workspace_id, old["policy_key"])).fetchone()[0]
        new_id = f"{old['policy_key']}-v{version}"
        db.execute(
            "INSERT INTO policies(id,policy_key,name,category,version,max_amount,requires_invoice,effective_from,note,created_at,workspace_id,authored_by,approved_by,approval_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'DRAFT')",
            (new_id, old["policy_key"], old["name"], old["category"], version, body.max_amount, int(body.requires_invoice), effective, body.note, now_iso(), workspace_id, request.state.user["id"], ""),
        )
        db.commit()
    append_audit("SYSTEM", "Policy draft created", f"{old['category']} policy {new_id} proposed for {effective}; maximum {money(body.max_amount)}. {body.note}".strip(), actor_name(request), workspace_id)
    with connect() as db:
        row = db.execute("SELECT * FROM policies WHERE id=? AND workspace_id=?", (new_id, workspace_id)).fetchone()
    return {"id": row["id"], "key": row["policy_key"], "name": row["name"], "category": row["category"], "version": row["version"],
            "maxAmount": row["max_amount"], "requiresInvoice": bool(row["requires_invoice"]), "effectiveFrom": row["effective_from"],
            "effectiveTo": row["effective_to"], "status": row["approval_status"], "note": row["note"]}


@app.post("/api/policies/{policy_id}/simulate")
def simulate_policy(policy_id: str, request: Request) -> dict[str, Any]:
    require_roles(request, "Policy Administrator", "Approver")
    workspace_id = request.state.user["workspaceId"]
    with LOCK, connect() as db:
        policy = db.execute("SELECT * FROM policies WHERE id=? AND workspace_id=? AND approval_status='DRAFT'", (policy_id, workspace_id)).fetchone()
        if policy is None:
            raise HTTPException(404, "Policy draft not found.")
        rows = db.execute("SELECT * FROM cases WHERE workspace_id=? AND category=? AND transaction_date>=? AND is_archived=0 ORDER BY submitted_at DESC", (workspace_id, policy["category"], policy["effective_from"])).fetchall()
        changes = []
        for case in rows:
            unresolved_evidence_risk = bool((policy["requires_invoice"] and case["missing_invoice"]) or case["duplicate_found"] or case["duplicate_flag"])
            conflict_types = {item[0] for item in db.execute("SELECT type FROM conflicts WHERE case_id=? AND status='OPEN'", (case["id"],)).fetchall()}
            conflict_types.discard("policy_limit_exceeded")
            if not policy["requires_invoice"]:
                conflict_types.discard("missing_invoice")
            unresolved_evidence_risk = unresolved_evidence_risk or bool(conflict_types)
            proposed = "MANUAL REVIEW" if unresolved_evidence_risk else "REJECT" if case["claimed"] > policy["max_amount"] else "APPROVE"
            prior_policy = db.execute("SELECT requires_invoice FROM policies WHERE id=? AND workspace_id=?", (case["policy_id"], workspace_id)).fetchone() if case["policy_id"] else None
            old_requires_invoice = bool(prior_policy["requires_invoice"]) if prior_policy else True
            base = int(case["base_confidence"])
            if case["claimed"] > case["policy_limit"]:
                base += 7
            if case["claimed"] > policy["max_amount"]:
                base -= 7
            if old_requires_invoice != bool(policy["requires_invoice"]) and case["missing_invoice"]:
                base += 22 if old_requires_invoice else -22
            confidence_after = max(25, min(99, base + int(case["calibration_adjustment"])))
            if proposed != case["decision"] or confidence_after != case["confidence"]:
                changes.append({"caseId": case["id"], "employee": case["employee"], "claimed": case["claimed"], "before": case["decision"], "after": proposed,
                                "confidenceBefore": case["confidence"], "confidenceAfter": confidence_after,
                                "reason": "Evidence risk requires review" if unresolved_evidence_risk else f"Claim is {'above' if proposed == 'REJECT' else 'within'} the proposed policy maximum."})
        decision_changes = sum(item["before"] != item["after"] for item in changes)
        confidence_changes = sum(item["confidenceBefore"] != item["confidenceAfter"] for item in changes)
        mean_shift = round(sum(item["confidenceAfter"] - item["confidenceBefore"] for item in changes) / len(rows), 2) if rows else 0
        result = {"policyId": policy_id, "policyVersion": policy["version"], "caseCount": len(rows), "changedCount": len(changes), "decisionChangedCount": decision_changes,
                  "confidenceChangedCount": confidence_changes, "averageConfidenceShift": mean_shift, "changes": changes, "testedAt": now_iso(),
                  "method": "Deterministic counterfactual from stored baseline confidence, proposed cap, invoice requirement and current case evidence; no case records mutated."}
        simulation_id = f"SIM-{uuid.uuid4().hex[:14].upper()}"
        db.execute("INSERT INTO policy_simulations(id,policy_id,workspace_id,created_by,result_json,created_at) VALUES(?,?,?,?,?,?)", (simulation_id, policy_id, workspace_id, request.state.user["id"], canonical(result), result["testedAt"]))
        db.execute("UPDATE policies SET tested_at=? WHERE id=?", (result["testedAt"], policy_id))
        db.commit()
    append_audit("SYSTEM", "Policy what-if simulation completed", f"{policy['category']} {policy_id}: {len(rows)} cases assessed; {len(changes)} projected decision changes; no case records mutated.", actor_name(request), workspace_id)
    return {"id": simulation_id, **result}


@app.get("/api/policies/{policy_id}/simulation")
def latest_policy_simulation(policy_id: str, request: Request) -> dict[str, Any]:
    with connect() as db:
        row = db.execute("SELECT s.id,s.result_json FROM policy_simulations s JOIN policies p ON p.id=s.policy_id WHERE s.policy_id=? AND s.workspace_id=? ORDER BY s.created_at DESC LIMIT 1", (policy_id, request.state.user["workspaceId"])).fetchone()
    if row is None:
        raise HTTPException(404, "No simulation has been run for this policy draft.")
    return {"id": row["id"], **json.loads(row["result_json"])}


@app.post("/api/policies/{policy_id}/approve")
def approve_policy(policy_id: str, body: StatusChange, request: Request) -> dict[str, Any]:
    require_roles(request, "Approver", "Policy Administrator")
    workspace_id = request.state.user["workspaceId"]
    approver_id = request.state.user["id"]
    with LOCK, connect() as db:
        draft = db.execute("SELECT * FROM policies WHERE id=? AND workspace_id=? AND approval_status='DRAFT'", (policy_id, workspace_id)).fetchone()
        if draft is None:
            raise HTTPException(404, "Policy draft not found.")
        if draft["authored_by"] == approver_id:
            raise HTTPException(409, "A different policy administrator must approve this draft.")
        simulation = db.execute("SELECT id FROM policy_simulations WHERE policy_id=? AND workspace_id=? AND created_at>=? ORDER BY created_at DESC LIMIT 1", (policy_id, workspace_id, draft["created_at"])).fetchone()
        if simulation is None:
            raise HTTPException(409, "Run a what-if simulation after the latest draft before approval.")
        current = db.execute("SELECT * FROM policies WHERE workspace_id=? AND policy_key=? AND approval_status='APPROVED' AND effective_to IS NULL ORDER BY version DESC LIMIT 1", (workspace_id, draft["policy_key"])).fetchone()
        if current is None or draft["effective_from"] <= current["effective_from"]:
            raise HTTPException(409, "The effective date conflicts with the active policy version.")
        effective_date = date.fromisoformat(draft["effective_from"])
        previous_day = (effective_date - timedelta(days=1)).isoformat()
        db.execute("UPDATE policies SET effective_to=? WHERE id=?", (previous_day, current["id"]))
        db.execute("UPDATE policies SET approval_status='APPROVED',approved_by=? WHERE id=?", (approver_id, policy_id))
        db.commit()
        row = db.execute("SELECT * FROM policies WHERE id=?", (policy_id,)).fetchone()
    append_audit("SYSTEM", "Policy version approved", f"{row['policy_key']} v{row['version']} approved by {actor_name(request)}; effective {row['effective_from']}. {body.reason}", actor_name(request), workspace_id)
    return {"id": row["id"], "key": row["policy_key"], "name": row["name"], "category": row["category"], "version": row["version"],
            "maxAmount": row["max_amount"], "requiresInvoice": bool(row["requires_invoice"]), "effectiveFrom": row["effective_from"],
            "effectiveTo": row["effective_to"], "status": row["approval_status"], "note": row["note"], "approvedBy": row["approved_by"]}


@app.get("/api/analytics")
def analytics(request: Request) -> dict[str, Any]:
    workspace_id = request.state.user["workspaceId"]
    with connect() as db:
        if request.state.user.get("role") == "Submitter":
            scope, scope_params = submitter_case_scope(request, "c")
            simple_scope, simple_params = submitter_case_scope(request)
            cases = db.execute(f"SELECT * FROM cases WHERE workspace_id=? AND is_archived=0 AND {simple_scope}", [workspace_id, *simple_params]).fetchall()
            feedback_records = db.execute(f"SELECT f.*,c.category FROM feedback f JOIN cases c ON c.id=f.case_id WHERE c.workspace_id=? AND {scope} AND f.approval_status='APPROVED' ORDER BY f.created_at DESC,f.id DESC", [workspace_id, *scope_params]).fetchall()
            conflict_cases = {row[0] for row in db.execute(f"SELECT DISTINCT x.case_id FROM conflicts x JOIN cases c ON c.id=x.case_id WHERE c.workspace_id=? AND {scope} AND x.status='OPEN'", [workspace_id, *scope_params]).fetchall()}
            event_count = db.execute(f"SELECT COUNT(*) FROM audit_events a JOIN cases c ON c.id=a.case_id WHERE a.workspace_id=? AND {scope}", [workspace_id, *scope_params]).fetchone()[0]
        else:
            cases = db.execute("SELECT * FROM cases WHERE workspace_id=? AND is_archived=0", (workspace_id,)).fetchall()
            feedback_records = db.execute("SELECT f.*,c.category FROM feedback f JOIN cases c ON c.id=f.case_id WHERE c.workspace_id=? AND f.approval_status='APPROVED' ORDER BY f.created_at DESC,f.id DESC", (workspace_id,)).fetchall()
            conflict_cases = {row[0] for row in db.execute("SELECT DISTINCT x.case_id FROM conflicts x JOIN cases c ON c.id=x.case_id WHERE c.workspace_id=? AND x.status='OPEN'", (workspace_id,)).fetchall()}
            event_count = db.execute("SELECT COUNT(*) FROM audit_events WHERE workspace_id=?", (workspace_id,)).fetchone()[0]
    latest_feedback_by_case: dict[str, sqlite3.Row] = {}
    for row in feedback_records:
        latest_feedback_by_case.setdefault(str(row["case_id"]), row)
    feedback = list(latest_feedback_by_case.values())
    calibration_feedback = [row for row in feedback if feedback_partition(str(row["case_id"])) == "calibration"]
    holdout_feedback = [row for row in feedback if feedback_partition(str(row["case_id"])) == "holdout"]
    outcomes = [bool(row["recommendation_correct"]) for row in feedback]
    confidence_squared_error = sum((float(row["confidence_before"]) / 100 - int(row["recommendation_correct"])) ** 2 for row in feedback) / len(feedback) if feedback else None
    risk_coverage = selective_risk_coverage(holdout_feedback)
    attribution: dict[str, int] = {}
    for row in feedback:
        stage = row["error_attribution"] or "Correct recommendation"
        attribution[stage] = attribution.get(stage, 0) + 1
    bins = []
    for lower in range(0, 100, 20):
        upper = lower + 20
        sample = [row for row in feedback if lower <= row["confidence_before"] < upper or (upper == 100 and row["confidence_before"] == 100)]
        bins.append({"range": f"{lower}–{upper}%", "count": len(sample),
                     "accuracy": round(sum(int(row["recommendation_correct"]) for row in sample) / len(sample) * 100) if sample else None})
    accuracy = sum(outcomes) / len(outcomes) if outcomes else None
    holdout_accuracy = sum(bool(row["recommendation_correct"]) for row in holdout_feedback) / len(holdout_feedback) if holdout_feedback else None
    category_groups: dict[str, list[sqlite3.Row]] = {}
    month_groups: dict[str, list[sqlite3.Row]] = {}
    matrix = {"APPROVE": {"actualApprove": 0, "actualReject": 0}, "REJECT": {"actualApprove": 0, "actualReject": 0}}
    abstained = 0
    high_confidence_errors = 0
    for row in feedback:
        category_groups.setdefault(str(row["category"]), []).append(row)
        month_groups.setdefault(str(row["created_at"])[:7], []).append(row)
        engine_decision = str(row["engine_decision"])
        actual = str(row["actual_outcome"])
        if engine_decision in matrix and actual in {"APPROVE", "REJECT"}:
            matrix[engine_decision]["actualApprove" if actual == "APPROVE" else "actualReject"] += 1
        elif engine_decision == "MANUAL REVIEW":
            abstained += 1
        if int(row["confidence_before"]) >= 80 and not row["recommendation_correct"]:
            high_confidence_errors += 1

    def group_metrics(groups: dict[str, list[sqlite3.Row]], key_name: str) -> list[dict[str, Any]]:
        metrics = []
        for group_key, sample in sorted(groups.items()):
            correct = sum(int(row["recommendation_correct"]) for row in sample)
            group_error = sum((float(row["confidence_before"]) / 100 - int(row["recommendation_correct"])) ** 2 for row in sample) / len(sample)
            metrics.append({key_name: group_key, "sampleCount": len(sample), "correctCount": correct,
                            "accuracy": round(correct / len(sample) * 100, 1),
                            "meanConfidence": round(sum(int(row["confidence_before"]) for row in sample) / len(sample)),
                            "confidenceSquaredError": round(group_error, 4)})
        return metrics

    return {
        "caseCount": len(cases), "openCases": sum(not row["resolved"] for row in cases),
        "manualReview": sum(row["decision"] == "MANUAL REVIEW" and not row["resolved"] for row in cases),
        "flaggedCases": sum(bool(row["duplicate_found"] or row["missing_invoice"] or row["id"] in conflict_cases) for row in cases),
        "averageConfidence": round(sum(row["confidence"] for row in cases) / len(cases)) if cases else 0,
        "feedbackCount": len(feedback_records), "approvedOutcomeCases": len(feedback),
        "correctRecommendations": sum(outcomes), "incorrectRecommendations": len(outcomes) - sum(outcomes),
        "recommendationAccuracy": round(accuracy * 100, 1) if accuracy is not None else None,
        "confidenceSquaredError": round(confidence_squared_error, 4) if confidence_squared_error is not None else None,
        "errorAttribution": attribution, "confidenceBins": bins,
        "calibrationFeedbackCount": len(calibration_feedback), "holdoutFeedbackCount": len(holdout_feedback),
        "holdoutAccuracy": round(holdout_accuracy * 100, 1) if holdout_accuracy is not None else None,
        "holdoutManualReviewCount": sum(row["engine_decision"] == "MANUAL REVIEW" for row in holdout_feedback),
        "holdoutRiskCoverage": risk_coverage,
        "evaluationSplit": {"method": "stable SHA-256 case-ID split v1", "calibrationSharePercent": 80, "holdoutSharePercent": 20, "independentUnit": "case", "metricsUseLatestApprovedOutcomePerCase": True},
        "confusionMatrix": {"approve": matrix["APPROVE"], "reject": matrix["REJECT"], "manualReviewCount": abstained,
                            "binaryRecommendationCount": sum(matrix[decision]["actualApprove"] + matrix[decision]["actualReject"] for decision in matrix)},
        "highConfidenceErrorCount": high_confidence_errors,
        "categoryMetrics": group_metrics(category_groups, "category"),
        "monthlyMetrics": group_metrics(month_groups, "month"),
        "auditEvents": event_count, "recalibration": "Bounded Bayesian adjustment from approved calibration-partition cases only; current case and holdout cases are excluded",
        "decisionDistribution": {decision: sum(row["decision"] == decision for row in cases) for decision in ["APPROVE", "REJECT", "MANUAL REVIEW"]},
    }


@app.get("/api/evaluation/benchmark")
def evaluation_benchmark(request: Request) -> dict[str, Any]:
    expected = [
        {"caseId": "TC-10482", "scenario": "Conflicting evidence routes to review", "expectedDecision": "MANUAL REVIEW"},
        {"caseId": "TC-10481", "scenario": "Supported claim is approved", "expectedDecision": "APPROVE"},
        {"caseId": "TC-10479", "scenario": "Policy violation is rejected", "expectedDecision": "REJECT"},
        {"caseId": "TC-10473", "scenario": "Multiple evidence gaps route to review", "expectedDecision": "MANUAL REVIEW"},
    ]
    with connect() as db:
        rows = db.execute("SELECT id,decision,created_by,assigned_to FROM cases WHERE workspace_id=? AND id IN (?,?,?,?)",
                          [request.state.user["workspaceId"], *[item["caseId"] for item in expected]]).fetchall()
    found = {row["id"]: row for row in rows}
    scenarios = []
    for item in expected:
        row = found.get(item["caseId"])
        if row is None:
            continue
        if request.state.user.get("role") == "Submitter" and row["created_by"] not in {request.state.user["id"], request.state.user["name"]} and row["assigned_to"] != request.state.user["id"]:
            continue
        actual = str(row["decision"])
        scenarios.append({**item, "actualDecision": actual, "passed": actual == item["expectedDecision"]})
    passed = sum(bool(item["passed"]) for item in scenarios)
    return {
        "benchmarkId": "trustchain.synthetic-demo.v1",
        "benchmarkType": "authored synthetic regression scenarios",
        "labelSource": "fixed expected decisions for bundled demonstration fixtures",
        "independentOutcomeLabels": False,
        "feedbackEligible": False,
        "scenarioCount": len(scenarios),
        "passCount": passed,
        "passRate": round(passed / len(scenarios) * 100, 1) if scenarios else None,
        "scenarios": scenarios,
    }


@app.get("/api/export/cases/{case_id}.json")
def export_case(case_id: str, request: Request) -> dict[str, Any]:
    ensure_case_access(request, case_id)
    workspace_id = request.state.user["workspaceId"]
    case = get_case(case_id, workspace_id=workspace_id)
    with connect() as db:
        events = db.execute("SELECT * FROM audit_events WHERE case_id=? AND workspace_id=? ORDER BY sequence", (case_id, workspace_id)).fetchall()
    case["auditEvents"] = [{"sequence": row["sequence"], "event": row["event"], "actor": row["actor"], "detail": row["detail"],
                            "occurredAt": row["occurred_at"], "previousHash": row["previous_hash"], "hash": row["event_hash"]} for row in events]
    return case


@app.get("/api/export/audit.json")
def export_audit_bundle(request: Request) -> dict[str, Any]:
    require_roles(request, "Auditor", "Reviewer", "Approver")
    workspace_id = request.state.user["workspaceId"]
    integrity = verify_audit(request)
    with connect() as db:
        events = db.execute("SELECT sequence,case_id,event,actor,detail,occurred_at,previous_hash,event_hash,payload_json FROM audit_events WHERE workspace_id=? ORDER BY sequence", (workspace_id,)).fetchall()
        latest = db.execute("SELECT id,employee,category,decision,confidence FROM cases WHERE workspace_id=? AND is_archived=0 ORDER BY updated_at DESC LIMIT 1000", (workspace_id,)).fetchall()
    bundle = {"schema": "trustchain.audit-export.v1", "workspaceId": workspace_id, "exportedAt": now_iso(), "integrity": integrity,
              "events": [{"sequence": row["sequence"], "caseId": row["case_id"], "event": row["event"], "actor": row["actor"], "detail": row["detail"], "occurredAt": row["occurred_at"], "previousHash": row["previous_hash"], "hash": row["event_hash"], "payload": json.loads(row["payload_json"])} for row in events],
              "caseIndex": [{"id": row["id"], "employee": row["employee"], "category": row["category"], "decision": row["decision"], "confidence": row["confidence"]} for row in latest],
              "verificationNote": "The export carries an Ed25519 signature and hash chain. Pin the public key fingerprint out of band to authenticate its origin; local SQLite storage is not immutable or externally witnessed."}
    bundle["signature"] = sign_audit_bundle(bundle)
    return bundle


@app.post("/api/audit/verify-bundle")
def verify_audit_bundle(bundle: dict[str, Any]) -> dict[str, Any]:
    events = bundle.get("events")
    if not isinstance(events, list) or len(events) > 100_000:
        raise HTTPException(422, "Upload a TrustChain audit export containing an events array (maximum 100,000 events).")
    previous_hash = "GENESIS"
    failed_sequence = None
    for event in events:
        if not isinstance(event, dict) or not isinstance(event.get("payload"), dict):
            failed_sequence = event.get("sequence") if isinstance(event, dict) else None
            break
        payload = event["payload"]
        calculated = hashlib.sha256(f"{previous_hash}|{canonical(payload)}".encode("utf-8")).hexdigest()
        if event.get("previousHash") != previous_hash or event.get("hash") != calculated:
            failed_sequence = event.get("sequence")
            break
        previous_hash = calculated
    signature_valid = validate_audit_signature(bundle)
    valid = failed_sequence is None and signature_valid is not False
    return {"valid": valid, "chainValid": failed_sequence is None, "signatureValid": signature_valid, "eventsChecked": len(events), "firstInvalidSequence": failed_sequence,
            "headHash": previous_hash, "verifiedAt": now_iso(), "source": "uploaded audit export"}


@app.delete("/api/cases/{case_id}", status_code=204)
def delete_case(case_id: str, request: Request) -> None:
    require_roles(request, "Workspace Administrator", "Reviewer")
    if case_id in {"TC-10482", "TC-10481", "TC-10479", "TC-10473", "TC-10126"}:
        raise HTTPException(409, "Seeded demonstration cases are protected.")
    with LOCK, connect() as db:
        row = db.execute("SELECT id FROM cases WHERE id=? AND workspace_id=? AND is_archived=0", (case_id, request.state.user["workspaceId"])).fetchone()
        if row is None:
            raise HTTPException(404, "Case not found.")
        db.execute("UPDATE cases SET is_archived=1,updated_at=? WHERE id=?", (now_iso(), case_id))
        db.commit()
    append_audit(case_id, "Case archived", f"Case {case_id} was removed from the active inbox. Its decision, evidence, and documents are retained for the audit record.", actor_name(request), request.state.user["workspaceId"])


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="127.0.0.1", port=8000, reload=True)
