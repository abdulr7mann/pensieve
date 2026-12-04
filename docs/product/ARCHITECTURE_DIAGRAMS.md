# PENSIEVE — Architecture Diagrams

**Status:** 2026-11-19 · Mermaid sources (render in any Mermaid-capable viewer: GitHub, GitLab, VS Code plugin, mermaid.live)
**Companion:** HLD.md §6 describes these flows in prose; LLD.md §15–16 has the algorithm specs.

## 1. System context — what talks to what

```mermaid
flowchart LR
    subgraph HOST["Operator host"]
        USER(("Operator"))
        subgraph RUNTIME["AI runtime (Hermes / Claude Code)"]
            ORCH["Orchestrator session\n(pensieve skill + 15 commands)"]
            AGENT["Isolated agents\nreconner·mapper·planner\ntester·validator·reporter"]
        end
        SDK["pensieve-sdk CLI\n24 modules · ~70 verbs\nzero-dep Node"]
        subgraph DOCKER["Per-engagement docker stack"]
            NET["pensieve-net\n(no default route)"]
            TOOLBOX["pensieve-toolbox\nKali-class tools\nunprivileged"]
            SQUID["squid egress proxy\nscope-derived allowlist\ntwo lanes + windows"]
        end
        ENG["Engagement directory\nSTATE·SCOPE·findings·evidence\nclientlist·vault·report"]
        TARGET(["In-scope target"])
    end
    USER -->|"/pensieve-*"| ORCH
    ORCH -->|"workflows + spawn"| AGENT
    ORCH -->|"deterministic verbs"| SDK
    AGENT -->|"briefs + receipts"| SDK
    SDK -->|"env.up / windows"| NET
    TOOLBOX -->|"ALL test traffic"| SQUID
    SQUID -->|"in-scope only"| TARGET
    SDK -->|"read/write file state"| ENG
    AGENT -->|"raw captures -> scratch"| ENG
```

## 2. Layered architecture (the GSD-lineage stack)

```mermaid
flowchart TB
    C["COMMAND LAYER — commands/*.md (15)\nthin wrappers: frontmatter + args"]
    W["WORKFLOW LAYER — workflows/*.md (14)\nsteps · gates · sdk calls · spawns"]
    A["AGENT LAYER — agents/*.md (10)\ntyped contracts, fresh contexts,\nneutral → runtime translation"]
    S["CLI BRIDGE — pensieve-sdk (Node, zero-dep)\nstate·scope·evidence·findings·report\nclientlist·vault·graph·checklist"]
    H["HOST-LANE TOOLS — tools/*.py (probe-and-instruct)\ntermshot·annotate_term·otp_watch"]
    F["FILE STATE — engagement dir (git-sealed)\n+ .env vault (0600)"]
    C --> W --> A
    W --> S
    A --> S
    S --> F
    S -.->|"child_process + probes"| H
    E["ENFORCEMENT — cross-cutting\nnetwork: squid default-deny · runtime: scope-guard + injection-scan · gates: status ladder"]
    E -.- C
    E -.- A
    E -.- S
```

## 3. Engagement lifecycle state machine (the gate spine)

```mermaid
flowchart TD
    S0([start]) --> S1[initialized]
    S1 -->|"scope interview (/pensieve-new-engagement)"| S2[scoped]
    S2 -->|"GATE: human approval recorded on SCOPE.md"| S3[recon]
    S3 -->|"GATE: box prerequisites — white: source, gray+: creds or waiver<br/>SELF-CHECK: target traffic transited the proxy"| S4[mapped]
    S4 -->|"planner emits per-item plans<br/>GATE: ROE-checker + auto-cite (unknown ids refuse)"| S5[planned]
    S5 -->|"GATE: every plan human-approved"| S6[testing]
    S6 -->|"isolated workers; drafts only<br/>independent validator replay<br/>(controls: TLS markers / body-quote)"| S7[validated]
    S7 -->|"findings.gate clean"| S8[reporting]
    S8 -->|"GATE: report.verify (no TODOs, no drift)<br/>+ human approval on REPORT.md"| S9[delivered]
    S9 -->|"fingerprint diff FIRST —<br/>drift means redo"| S10[retesting]
    S10 -->|"outcomes: fixed / retained<br/>worse = NEW finding"| S11[closed]
    S9 -->|"no-retest lane<br/>(chain intact, stack down)"| S11
```

## 4. The testing data path (evidence discipline)

```mermaid
sequenceDiagram
    autonumber
    participant P as Planner
    participant O as Orchestrator
    participant WK as Isolated tester worker
    participant TB as Toolbox (via squid)
    participant T as Target
    participant L as Evidence ledger
    participant V as Independent validator
    participant R as Report compiler
    P->>O: per-item plan (cites checklist/clientlist ids)
    Note over O: GATE: auto-cite — unknown id refuses<br/>GATE: human approves plan
    O->>WK: spawn (contract + injected runbooks)
    WK->>TB: run commands (in-scope only)
    TB->>T: probe via squid allowlist
    T-->>TB: response (body recorded, not just status)
    WK->>L: raw capture (per-worker scratch)
    O->>L: SERIAL merge → hash chain verify
    WK->>O: DRAFT finding (CWE + CVSS vector)
    Note over O: severity computed by SDK, never the model
    V->>T: independent replay from writeup alone
    Note over V: CWE-class controls enforced at<br/>draft→validated (markers / body-quote)
    V->>O: validated | rejected (+rationale)
    R->>R: assemble skeleton (register, evidence,<br/>attack path, figures+captions)
    Note over R: GATE: no unresolved drafts, no TODOs,<br/>no register divergence
    O->>R: human approval frontmatter
    R-->>O: REPORT.md (+ PDF / deliverable folder)
```

## 5. Client-checklist flow (the v0.13 tracker lane)

```mermaid
flowchart TD
    XL["Client workbook (.xlsx/.csv)\nMAY contain duplicate row numbers"] -->|"clientlist.import\n(pristine byte-copy kept)"| SNAP["Snapshot JSON\nrows: CR-sheet-pos ids\nscenario_sha256 frozen"]
    SNAP -->|"clientlist.write\n(tier-validated)"| VERD["Verdicts:\nNo+done / No+N-A /\nYes+finding-id / EMPTY+blocker"]
    VERD -->|"notes-only rows NEVER count covered"| ST["status + STATE digest progress"]
    SNAP -->|"planner cites CR ids"| GATE["checklist.gate\nunknown CR ⇒ refuse"]
    VERD -->|"clientlist.export"| CMP{"scenario hash\nstill identical?"}
    CMP -->|yes| OUT["Updated workbook copy\n(atomic, byte-identical scenarios)"]
    CMP -->|drift| REF["REFUSE — client edited the\nscenario text; re-import required"]
```

## 6. Containment data flow (two-lane egress)

```mermaid
flowchart LR
    subgraph CONT["toolbox container — pensieve-net only"]
        AG["agent commands"]
    end
    AG --> SQ{"squid"}
    SQ -->|"lane 1: dstdomain allowlist\nfrom SCOPE.md, scoped ports only"| TGT["in-scope target"]
    SQ -->|"lane 2: provision lane\n(EMPTY at rest)"| REG["package registries\nonly during ADR-014 windows"]
    SQ -->|"everything else"| X["connection refused"]
    HK["host-side tools (hook layer):\nscope-guard BLOCKS out-of-scope\ninjection-scan flags target-content\nprompt injection"] -.-> AG
```

## 7. Swarm wave (v0.11 isolation)

```mermaid
flowchart TD
    AP["approved per-item plans"] --> WAVE{"wave: min(max_parallel,\ntier cap, approved)"}
    WAVE --> W1["worker 1 (item A)"]
    WAVE --> W2["worker 2 (item B)"]
    WAVE --> W3["worker N (item X)"]
    W1 --> S1["scratch evidence"]
    W2 --> S2["scratch evidence"]
    W3 --> S3["scratch evidence"]
    S1 & S2 & S3 --> MERGE["SERIAL merge into ledger\n(hash chain stays valid across\nthe concurrent wave)"]
    MERGE --> DRAFTS["draft findings only\n(producer ≠ checker preserved)"]
    DRAFTS --> NEXT{"more approved plans?"}
    NEXT -->|yes| WAVE
    NEXT -->|no| VAL["independent validation lane"]
```

## 8. Retest fingerprint gate (v0.13)

```mermaid
flowchart TD
    RE["/pensieve-retest"] --> FD{"recon.fingerprint-diff\nlive markers vs FINGERPRINT.md"}
    FD -->|"same:true"| REPLAY["per-finding replay\noutcomes: fixed=retested_pass\nretained=retested_fail"]
    FD -->|"drift (named, both sides)"| ABORT["STOP: verdicts against a\ndifferent build are void →\nre-fingerprint (History kept) + redo"]
    REPLAY --> FLIP["report 'Retest Verdict Flips'\nfixed AND retained lists;\nworse = register a NEW finding"]
```

## 9. Vault + OTP economy (secrets hygiene)

```mermaid
flowchart LR
    OP(("Operator")) -->|"value via STDIN only"| VS["vault.set"]
    VS --> ENV["<eng>/.env — JSON slots\n0600 · atomic · gitignored"]
    VS -->|"existing key"| ROT["<key>.old.n preserved\n(same atomic write)"]
    ENV --> MG["vault.get/list/verify\nMASKED: length + sha8 only\n(no flag prints a value)"]
    EV["evidence.put"] -->|"note/basename contains\na vault KEY name"| WARN["non-fatal warning\n(names the key only)"]
    OTP["otp_watch.py"] -->|"0.5s poll of a file the\nOPERATOR drops a code into"| TGT2["adb input / xdotool entry"]
    NOTE["HARD INVARIANT: no PENSIEVE tool ever requests\nor reads SMS/IVR/email/authenticator channels"]
```

## 10. Deployment view

```mermaid
flowchart TB
    subgraph HOSTM["operator machine (single host, fully local)"]
        RT["runtime + pensieve install\n(~/.claude or ~/.hermes via ./install.sh)"]
        SDKP["~/.pensieve/bin/pensieve-sdk (PATH)"]
        VENV["~/.pensieve/venv — host-lane python\nopenpyxl · Pillow (probed, optional)"]
        subgraph ENGSTACK["per-engagement compose project"]
            NET2["pensieve-net bridge"]
            TB2["pensieve-toolbox:local"]
            SQ2["squid (conf read-only;\n2 writable dstdomain files)"]
        end
        DIRS["engagement dirs (git repos)\nTHE durable state"]
    end
    RT --> SDKP
    SDKP -.-> VENV
    TB2 --- NET2 --- SQ2
    SDKP --> DIRS
    SDKP --> ENGSTACK
```

## 11. Module dependency sketch (SDK internals, simplified)

```mermaid
flowchart LR
    subgraph CORE["state spine"]
        ST[state] --> CK[checklist] & FN[findings] & CF[config]
    end
    ST --> AP[approvals] & AU[audit]
    FN --> EV[evidence] --> VL[vault]
    FN --> RP[report] --> PD[pdf] & GR[graph]
    CL[clientlist] --> CK
    ST --> CL
    SC[scope] --> EN[env] & TL[tools] & MO[monitor]
    RC[recon] --> GR
    SB[subagent] --> SKL[skills] & RB[runbook]
    PK[pack] --> RB
    SEC[security sanitize] -.->|"sanitizes all responses"| ST
```
