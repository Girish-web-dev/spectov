# TrustChain AI

TrustChain AI is an explainable, self-auditing decision application for reimbursement review. It turns a request and its source documents into a versioned decision trace: evidence and provenance, conflicts, uncertainty, policy checks, confidence, human review, outcomes, and error attribution.

## Run the application

Requirements: Node.js 20+ and Python 3.11+.

```bash
npm install
npm run dev
```

The launcher creates `.venv`, installs or updates API dependencies when `backend/requirements.txt` changes, starts FastAPI, waits for API health, and then starts Vite. Open <http://127.0.0.1:5173>. The API explorer is at <http://127.0.0.1:8000/docs>. Stop both processes with Ctrl+C.

Sign in with the local evaluation account:

```text
Email:    nisha.rao@northstar.local
Password: TrustChain!2026
```

The account can be configured before the first run with `TRUSTCHAIN_DEMO_EMAIL`, `TRUSTCHAIN_DEMO_PASSWORD`, and `TRUSTCHAIN_DEMO_NAME`. Passwords are stored as salted PBKDF2-HMAC-SHA256 digests. Sessions use a 12-hour HttpOnly, SameSite=Strict cookie. Set `TRUSTCHAIN_COOKIE_SECURE=true` when serving over HTTPS.

## Functional workflows

### Intake and decisioning

- Create a reimbursement case, either submitting it for analysis or saving it as a draft.
- Upload PDF, PNG/JPEG, CSV, XLSX, JSON, and text source documents up to 15 MB. The service checks file signatures for supported binary formats, records SHA-256 provenance, rejects duplicate bytes within a case, and keeps the original file.
- Extract evidence with source name, excerpt, page where available, extraction method, and confidence. Failed processing can be retried. Scanned images and image-only PDF pages use bundled RapidOCR models with CPU inference; Tesseract remains an optional fallback. OCR line scores are matched to parsed fields so uncertain values are individually marked for review.
- Evaluate invoice completeness and agreement, category policy caps, duplicates, source conflicts, date anomalies, payment-state conflicts, and policy effective dates. Route to `APPROVE`, `REJECT`, or `MANUAL REVIEW` with explicit uncertainties.
- Inspect a graph linking the request, claim, documents, evidence, policy, conflicts, decision, and eventual outcome.

### Human review and learning

- Assign cases to reviewers, set due dates and priority, filter the inbox by draft, assignment, overdue status, approval, risk, resolution, or closure, and see lifecycle history.
- Export the currently filtered case list to CSV with employee, category, vendor, claim amount, decision, confidence score, workflow state, reviewer, and submission time. Text fields are escaped against spreadsheet formula execution.
- Open **Portfolio intelligence** for accessible-case claim exposure, vendor concentration, category mix, cases routed to human review, and operational signals for evidence issues, unassigned work, and overdue service targets. Selecting a vendor, category, or signal opens a representative case.
- Use **Ctrl+K** (or **Cmd+K** on macOS) to open the command palette. Search by case ID, employee, category, or vendor; navigate to workspace pages; create a case when permitted; and export the audit bundle when the user's role allows it. Arrow keys and Enter work in the palette.
- Correct an extracted fact without changing the original source file. The correction has an actor and reason, is audited, and triggers a new decision trace.
- Record an actual outcome and correctness label. Overriding a binary engine recommendation or reporting an incorrect recommendation creates a pending approval. A different authorized person must approve it before it can resolve the case or influence confidence calibration.
- Reopen reviewed cases with a reason, revise evidence and rerun the decision, then close them with a separate reason.
- Review recommendation accuracy, confidence bands, and error attribution. The Evaluation Lab adds an approved-outcome decision matrix, category and monthly quality summaries, high-confidence error count, and guided links into representative evidence scenarios. Approved outcomes use a stable case-ID SHA-256 split: calibration cases can inform future confidence adjustments, while holdout cases appear in a separate empirical risk-versus-coverage view and never update confidence. Metrics use the latest approved outcome per case. The split is a monitoring control, not a formal statistical guarantee; small holdouts are unstable and must be interpreted with sample sizes. A separate synthetic regression panel checks fixed expected decisions for bundled demo fixtures; these authored expectations never enter reviewer accuracy or calibration and are not independent performance evidence. Its confidence squared error is a descriptive mean squared distance from the heuristic confidence score to the correct/incorrect label; it is not a Brier score because the engine confidence is not a calibrated probability. Only independently approved calibration-partition feedback adjusts later confidence. Historical traces are not rewritten.

### Governance, access, and integrations

- Use the workspace roles Submitter, Reviewer, Approver, Policy Administrator, Auditor, and Workspace Administrator. Role checks are enforced in API routes; accounts can be created, disabled, and changed by a workspace administrator. Records and audit queries are workspace scoped.
- Switch between workspaces from the sidebar selector or create a new workspace as an administrator. Memberships are stored independently from user accounts, and the selected workspace is bound to the authenticated server session. New workspaces receive their own seeded policy library and isolated cases, evidence, outcomes, integrations, and audit chain; switching workspaces never copies or exposes Northstar Labs records.
- Add an existing TrustChain account as a member of another workspace and assign a role for that workspace only. Their existing login is reused; this local action does not send an email. A role or account suspension in one workspace does not silently change other workspace memberships.
- Create an effective-dated policy draft. Run a deterministic what-if comparison against eligible cases. A different authorized person must approve the draft before it replaces the current policy version. Existing decisions retain their policy snapshot.
- Create and revoke workspace integration bearer tokens. Tokens have Submitter scope and are shown once. `POST /api/integrations/cases` accepts an `external_id` to make ingestion idempotent; replayed IDs return the existing case. See OpenAPI for request fields and document upload APIs.
- Subscribe public HTTPS endpoints to case, decision, review, outcome, and policy events. Deliveries are queued asynchronously, signed with HMAC-SHA256, listed with response/error history, and can be retried. The dispatcher rejects private/reserved address resolutions, pins the resolved public IP for the TLS connection, and does not follow redirects. Configure only endpoints you control and validate `X-TrustChain-Signature` against the exact raw body with a constant-time comparison.
- Export a JSON audit bundle containing workspace events and case index. It includes the SHA-256 linked event chain and an Ed25519 signature. The public key is included; pin its fingerprint out of band to authenticate the signer. Upload an export in **Audit trail → Verify an export** to check the chain and local workspace signature.
- Profile menu provides the signed-in user's details and a working sign-out action.

Portfolio intelligence summarizes the cases available to the signed-in role and updates when the case list is refreshed. Its exposure and signal counts describe workflow state; they are not verified fraud findings or independently measured decision quality. Reviewer accuracy remains in the Evaluation Lab and requires approved outcome labels.

## Decision trace and confidence

Each new analysis is stored as an immutable decision-trace version. Schema 1.2 includes a reasoning path specific to the case, the policy snapshot, source-linked evidence snapshots with document SHA-256 hashes, conflict and deterministic-rule snapshots, explicit uncertainty items, and the inputs to the confidence score. `GET /api/cases/{case_id}/trace` returns this machine-readable trace. Later human outcomes are linked to the decision record through feedback, the audit ledger, and the evidence graph; they do not rewrite the original trace. Older records retain the schema and model version used when they were created.

Confidence is a transparent evidence-coverage and source-reliability score with deterministic risk penalties and a bounded Bayesian-smoothed adjustment from approved calibration-partition cases, excluding the current case and the holdout partition. The trace exposes the coverage fields, average source confidence, individual penalties, calibration sample count and adjustment formula. Confidence is a decision-support score, not a probability guarantee. Evaluation reports empirical outcome and risk-versus-coverage measures from a case-separated holdout; it does not claim conformal or other formal risk guarantees.

## Research basis

The held-out risk-versus-coverage view follows the selective-prediction framing: measure the error rate among cases handled automatically while showing how many cases remain covered as the score threshold changes. It is descriptive for this rule engine and its heuristic score. The app does not claim the finite-sample guarantee from conformal risk-control methods because it currently lacks a sufficiently large independent outcome sample. Likewise, probability-calibration methods such as temperature scaling are not applied to this non-probabilistic confidence score. References: [Geifman & El-Yaniv, *Selective Classification for Deep Neural Networks* (NeurIPS 2017)](https://papers.neurips.cc/paper/2017/file/4a8423d5e91fda00bb7e46540e2b0cf1-Paper.pdf), [Angelopoulos et al., *Conformal Risk Control* (ICLR 2024)](https://proceedings.iclr.cc/paper_files/paper/2024/hash/f3549ef9b5ff520a7e41ff3cc306ab2b-Abstract-Conference.html), and [Guo et al., *On Calibration of Modern Neural Networks* (ICML 2017)](https://proceedings.mlr.press/v70/guo17a.html).

## Data and security boundaries

SQLite metadata, uploaded documents, webhook signing secrets, and the local Ed25519 signing key live under `data/`. Set `TRUSTCHAIN_DATA_DIR` before startup to move them. Database schema changes are applied in place; existing cases and decision histories are retained.

This version is a local evaluation application, not a production deployment. Submitter and integration-token reads are scoped to owned or assigned cases; reviewers, approvers, and auditors can access workspace cases according to their role. It does not include managed identity/SSO, MFA, password recovery, encrypted database/object storage, malware scanning, managed secrets, rate limiting, multi-region backups, external timestamping, or immutable/WORM storage. The hash chain detects edits; a signature authenticates an export against a pinned key; neither prevents an administrator of the local machine from changing the SQLite database or replacing local key material. Do not use the default credentials or local storage for real employee financial records without a hardened deployment and security review.
