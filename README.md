# RadFlow — IHE Scheduled Workflow.b (SWF.b) Radiology Simulator & Protocol Lab

![RadFlow Logo](public/radflow-wordmark.png)

**RadFlow** is an educational full-stack Radiology Department Simulator and Healthcare Interoperability Protocol Laboratory. It models the clinical and technical pathway of an imaging examination—from front-desk patient registration and physician order entry to scheduling, scanner worklist queries, live acquisition progress tracking, PACS archiving, storage commitment, and diagnostic image viewing—grounded in the official **IHE Radiology Scheduled Workflow.b (SWF.b)** Integration Profile (**IHE RAD Technical Framework Rev. 23.0**).

> [!IMPORTANT]
> **Educational & Non-Clinical Notice:** All patient identities in RadFlow are fictional, all clinical scenarios are educational demonstrations, and all generated DICOM images are synthetic 16-bit non-diagnostic mathematical phantoms. RadFlow makes **no claim of clinical certification, medical device regulatory clearance, or formal IHE Connectathon validation**.

---

## Table of Contents

1. [Project Overview & Dual-Engine Architecture](#1-project-overview--dual-engine-architecture)
2. [How to Run the Project (Frontend, Backend & Optional Orthanc PACS)](#2-how-to-run-the-project-frontend-backend--optional-orthanc-pacs)
3. [What Has Been Completed (Phases 0–6 & UI Tracks U0–U4)](#3-what-has-been-completed-phases-06--ui-tracks-u0u4)
4. [Clinical Deployment Gate & Future Extensions](#4-clinical-deployment-gate--future-extensions)
5. [IHE Profiles, Actors & Transactions Implemented](#5-ihe-profiles-actors--transactions-implemented)
6. [Repository Structure](#6-repository-structure)
7. [Colleague & Developer Guides](#7-colleague--developer-guides)

---

## 1. Project Overview & Dual-Engine Architecture

In a real hospital, administrative systems (Registration / EHR / RIS) exchange demographic and order paperwork using **HL7 v2.5.1 over MLLP (Minimal Lower Layer Protocol)**, whereas imaging scanners (CT, MR, X-Ray) and PACS archives communicate using **DICOM DIMSE (DICOM Message Service Element)**. The **Radiology Information System (RIS / Order Filler)** and **PACS (Image Manager / Image Archive)** sit at the center, bridging both protocols.

RadFlow separates the **clean clinical workspace** from the **deep technical protocol laboratory**:
- **Clinical Screens (`Overview`, `Patients`, `Orders`, `Schedule`, `Modality`, `PACS`, and the `Study Viewer`):** Present an intuitive, jargon-free clinical user experience for front-desk staff, ordering physicians, radiology schedulers, technologists, and radiologists.
- **Technical & Teaching Screens (`IHE Monitor`, `Network & IHE`, `Demo Guide`):** Expose every underlying IHE actor, transaction code (`RAD-1` through `RAD-16`), line-by-line HL7 v2.5.1 segment breakdown (`MSH`, `EVN`, `PID`, `PV1`, `ORC`, `TQ1`, `OBR`, `IPC`, `MSA`), raw DICOM DIMSE dataset dump, actor sequence diagram, and live socket probe.

```mermaid
flowchart LR
  UI["React Frontend (:5173)\nSimulator Mode OR Live Network Mode"] <-->|"REST + SSE (:3001)"| API["Fastify Backend + Shared Domain\n+ PPS Manager"]
  API <-->|"HL7 v2.5.1 over MLLP (:12575)\nRAD-1, RAD-2, RAD-3, RAD-4, RAD-12, RAD-13"| HL7["HL7 MLLP Engine\n(Validator + MSA/ERR ACK + DLQ)"]
  API <-->|"DICOM DIMSE (:10404)\nC-ECHO, RAD-5 MWL, RAD-6/7 MPPS,\nRAD-8 C-STORE, RAD-10 Storage Commitment"| DIMSE["Embedded DIMSE Hub\n(dcmjs-dimse SCP & SCU)"]
  DIMSE -.->|"Optional RAD-8 C-STORE (:4242)"| ORTH["Isolated Orthanc PACS\n(Docker Container)"]
```

### Dual Execution Modes
1. **Browser Simulator Mode (Default / Offline):** Runs 100% inside the browser using the pure TypeScript reducer in `shared/domain` and `localStorage` persistence (`radflow-v2`, with automatic migration from legacy `radflow-v1`). Zero external processes required.
2. **Live Network Server Mode (Real DIMSE + HL7 MLLP):** Connects the React frontend to the local Node.js backend (`http://127.0.0.1:3001`), which opens real TCP sockets on port **`10404` (DICOM DIMSE)** and port **`12575` (HL7 v2.5.1 MLLP)** and streams live state updates back to the browser over **Server-Sent Events (`/api/events/stream`)**.

---

## 2. How to Run the Project (Frontend, Backend & Optional Orthanc PACS)

### Prerequisites
- **Node.js** `20.19+` or `22.12+` and **npm**
- *(Optional)* **Docker Desktop** if you want to run the external isolated **Orthanc test PACS** container (RadFlow includes an embedded DIMSE PACS archive out of the box, so Docker is completely optional).

### Step 1 — Install Dependencies
```bash
npm install
```

### Step 2 — Run the Frontend (Vite React App)
```bash
npm run dev
```
- Opens on **http://127.0.0.1:5173/**.
- In this terminal alone, RadFlow works immediately in **Local simulation** mode.

### Step 3 — Run the Backend Protocol Server (Real DICOM DIMSE + HL7 v2.5.1 MLLP)
Open a **second terminal** in the project root and run:
```bash
npm run dev:server
```
- Starts the **Fastify REST + SSE API** on **http://127.0.0.1:3001**
- Starts the **DICOM DIMSE SCP Listener** on **`127.0.0.1:10404`** (`AE Title: RADFLOW_RIS`)
- Starts the **HL7 v2.5.1 MLLP TCP Listener** on **`127.0.0.1:12575`**
- In the web UI at `http://127.0.0.1:5173/`, click **"Local simulation"** in the top bar (or open **Network & IHE** in the sidebar and click **"Live Network Server"**) to switch the UI to live network sockets.

### Step 4 — *(Optional)* Run Isolated Orthanc Docker PACS & Seed Synthetic DICOM Files
If Docker is running and you want to test against an external Orthanc PACS:
```bash
docker compose up -d
PACS_TARGET=orthanc npm run seed:orthanc
```
- Orthanc DICOM port: `127.0.0.1:4242` (`AE Title: ORTHANC`)
- Orthanc Web Explorer: `http://127.0.0.1:8042` (credentials in `orthanc/orthanc.json`: `radflow` / `radflow-dev-only`)
- You can also seed the built-in RadFlow DIMSE archive without Docker via `npm run seed:orthanc`.

### Step 5 — Run Automated Tests & Production Build
```bash
npm test
npm run build
```
- `npm test` runs 13 automated unit and live-socket integration tests across `shared/domain/workflow.test.ts` and `server/protocols.test.ts` (verifying state transitions, V1-to-V2 storage migration, real DIMSE `C-ECHO`, `C-FIND` MWL, `N-CREATE`/`N-SET` MPPS, `C-STORE`, `N-ACTION`/`N-EVENT-REPORT` Storage Commitment, and HL7 v2.5.1 MLLP validation).
- `npm run build` type-checks (`tsc --noEmit`) and bundles the production frontend into `dist/`.

---

## 3. What Has Been Completed (Phases 0–6 & UI Tracks U0–U4)

| Phase / Track | Status | Summary of Completed Work |
|---|---|---|
| **Phase 0 — Foundations & SWF.b Data Model** | ✅ **Done** | Split the codebase into `shared/domain/`, `server/`, `src/ui/`, `src/app/`, and `src/components/`. Upgraded the domain model to `version: 2` with official **SWF.b Real-World Model identifiers**: 1:1 `placerOrderNumber` ↔ `fillerOrderNumber`, `accessionNumber` (`0008,0050`), `requestedProcedureId`, `studyInstanceUid` (`2.25.<uuid>`), patient `issuer` (Assigning Authority), and explicit `scheduledSteps` and `performedSteps` arrays. Added automatic migration from `version: 1` storage. |
| **Phase 1 — Isolated Orthanc Test PACS & Synthetic DICOM** | ✅ **Done** | Created `docker-compose.yml` and `orthanc/orthanc.json` bound strictly to `127.0.0.1` (`:4242` / `:8042`). Built `server/syntheticDicom.ts` to generate standards-compliant 16-bit monochrome (`MONOCHROME2`) synthetic DICOM phantom datasets for `CT`, `MR`, and `XR`, plus `scripts/seed-orthanc.ts`. |
| **Phase 2 — Real DICOM DIMSE Networking (`dcmjs-dimse`)** | ✅ **Done** | Built `server/dicomHub.ts` implementing an embedded multi-service DIMSE SCP & SCU client: **`C-ECHO`** Verification, **`RAD-5` Modality Worklist (`C-FIND`)** supporting both *Broad* and *Patient-Based* queries, **`RAD-6` & `RAD-7` MPPS (`N-CREATE` & `N-SET`)** with configurable **PPS Manager** forwarding (`RAD TF-1: 34.1.1.5`), **`RAD-8` Modality Images Stored (`C-STORE`)**, and **`RAD-10` Storage Commitment Push Model (`N-ACTION` + `N-EVENT-REPORT`)** supporting `ACQUIRED → STORED → ARCHIVED`. |
| **Phase 3 — HL7 v2.5.1 MLLP Integration Engine** | ✅ **Done** | Built `server/hl7Engine.ts` with raw TCP MLLP framing (`0x0B ... 0x1C 0x0D`), retry semantics, an outbound Dead-Letter Queue (DLQ), structural HL7 v2.5.1 validation, `MSA` (`AA`/`AE`/`AR`) + `ERR` acknowledgement generation, and message builders for **`RAD-1`** (`ADT^A04`), **`RAD-12`** (`ADT^A08` & `ADT^A40` Merge), **`RAD-2` / `RAD-3`** (`OMG^O19`), and **`RAD-4` / `RAD-13`** (`OMI^O23` with the `IPC` segment targeting the Image Manager). |
| **Phase 4 — Official IHE Mapping & Draft Integration Statement** | ✅ **Done** | Researched the official IHE RAD TF Rev. 23.0 & ITI TF Rev. 20.0 volumes. Corrected the V0 mapping misconceptions (`RAD-4` targets the Image Manager rather than the modality; MPPS routes through the PPS Manager; `RAD-10` Storage Commitment precedes final archival). Authored `docs/IHE_PROFILES.md`, `docs/IHE_ITI_PROFILES.md`, `docs/IHE_SWF_MAPPING.md`, and `docs/IHE_INTEGRATION_STATEMENT.md`. |
| **Phase 5 & UI Track U3 — Expanded Workflow Model (`PIR`, `PAM`, `IOCM`, `RAD-11/14/16`, `WIA`, `PIX/PDQ`)** | ✅ **Done** | Implemented emergency unidentified trauma patient registration (`registerTrauma`), side-by-side **PIR / PAM Patient Merge & Study Reconciliation** (`mergePatients` via `ADT^A40` `RAD-12` / `ITI-30`), multi-step procedure ordering, **Order Cancellation** (`cancelOrder` via `OMG^O19 CA`), **Procedure Rescheduling** (`reschedule` via `OMI^O23 XO` `RAD-13`), **MPPS Discontinuation** (`discontinue` via `N-SET DISCONTINUED` `RAD-7`), **Image Availability & Study Root Query** (`RAD-11` / `RAD-14` via `queryStudyRoot`), **IOCM Image Rejection** (`rejectImage` via `RAD-66` Key Object Selection `C-STORE`), **IHE WIA DICOMweb** (`GET /api/dicomweb/studies` QIDO-RS and `GET /api/dicomweb/studies/:studyUid` WADO-RS), and **IHE PIX / PDQ** (`GET /api/iti/pix-pdq`). |
| **Phase 6 & UI Track U4 — Security, Audit Trail & Authorization (`CT`, `ATNA`, `IUA`)** | ✅ **Done** | Built `server/securityHub.ts` and `src/components/SecurityAuditPanel.tsx` (`Security & ATNA` workspace screen): **IHE Consistent Time (`ITI-1`)** NTP clock sync check (`POST /api/security/ct/sync`), **IHE ATNA (`ITI-19` / `ITI-20`)** automatic RFC 5424 + RFC 3881 DICOM XML audit record generation for every clinical/interoperability event plus RESTful ATNA HL7 FHIR R4 `AuditEvent` Bundle endpoint (`GET /api/fhir/AuditEvent`), and **IHE Internet User Authorization (`ITI-71`, `ITI-72`, `ITI-102`, `ITI-103`)** OAuth 2.0 / HMAC-SHA256 JWT token issuance, Bearer propagation, and token introspection. |

---

## 4. Clinical Deployment Gate & Future Extensions

While all software mechanisms across **Phases 0 through 6** and **UI Tracks U0 through U4** are implemented and tested in this repository, **RadFlow remains strictly an educational simulator for fictional, non-diagnostic data**. Before any real-world hospital or clinical deployment could ever be considered, an organization would separately need to complete:
1. **External IHE Connectathon & Gazelle Testing:** Formal third-party vendor-to-vendor testing against the IHE Gazelle testbed.
2. **Production PKI & Hardware HSM Certificates:** Provisioning hospital-issued X.509 mutual TLS certificates on physical modalities, RIS, and PACS servers.
3. **Regulatory & Legal Compliance:** Formal HIPAA / GDPR privacy impact assessments, encryption-at-rest key management, high-availability disaster recovery, and FDA / EU MDR medical device regulatory clearance.

---

## 5. IHE Profiles, Actors & Transactions Implemented

| Step | IHE Code | Transaction Name | From Actor → To Actor | Standard / Wire Protocol |
|---|---|---|---|---|
| **1** | **RAD-1** | Patient Registration | `ADT Patient Registration` → `DSS/Order Filler` | HL7 v2.5.1 `ADT^A04^ADT_A01` (MLLP `:12575`) |
| **1b** | **RAD-12** | Patient Update / Merge | `ADT Patient Registration` → `DSS/OF` & `Image Manager` | HL7 v2.5.1 `ADT^A08` / `ADT^A40` (MLLP `:12575`) |
| **2** | **RAD-2** | Placer Order Management | `Order Placer` → `DSS/Order Filler` | HL7 v2.5.1 `OMG^O19^OMG_O19` (MLLP `:12575`) |
| **2b** | **RAD-3** | Filler Order Management | `DSS/Order Filler` → `Order Placer` | HL7 v2.5.1 `OMG^O19^OMG_O19` (MLLP `:12575`) |
| **3** | **RAD-4** | Procedure Scheduled | `DSS/Order Filler` → **`Image Manager (PACS)`** | HL7 v2.5.1 `OMI^O23^OMI_O23` with `IPC` (MLLP `:12575`) |
| **3b** | **RAD-13** | Procedure Update | `DSS/Order Filler` → `Image Manager (PACS)` | HL7 v2.5.1 `OMI^O23^OMI_O23` (MLLP `:12575`) |
| **4** | **RAD-5** | Query Modality Worklist | `Acquisition Modality` → `DSS/Order Filler` | DICOM MWL `C-FIND` (`1.2.840.10008.5.1.4.31`, DIMSE `:10404`) |
| **5** | **RAD-6** | Modality Procedure Step In Progress | `Acquisition Modality` → **`PPS Manager`** → `DSS/OF` & `Image Manager` | DICOM MPPS `N-CREATE` (`1.2.840.10008.3.1.2.3.3`, DIMSE `:10404`) |
| **6** | **RAD-7** | Modality Procedure Step Completed | `Acquisition Modality` → **`PPS Manager`** → `DSS/OF` & `Image Manager` | DICOM MPPS `N-SET` (`1.2.840.10008.3.1.2.3.3`, DIMSE `:10404`) |
| **7a** | **RAD-8** | Modality Images Stored | `Acquisition Modality` → `Image Archive (PACS)` | DICOM Storage `C-STORE` (CT / MR / CR SOP Classes, DIMSE `:10404` or `:4242`) |
| **7b** | **RAD-10** | Storage Commitment | `Acquisition Modality` ↔ `Image Manager (PACS)` | DICOM Storage Commitment Push `N-ACTION` / `N-EVENT-REPORT` (`1.2.840.10008.1.20.1`) |
| **8** | **RAD-16** | Retrieve & Review Images | `Image Display` ↔ `Image Archive (PACS)` | Custom HTML5 Canvas Viewer (**BIR / CPI / KIN** tools) |

---

## 6. Repository Structure

```text
radflow/
├── docs/
│   ├── ARCHITECTURE_AND_CLINICAL_GUIDE.html  # Complete interactive HTML visual handbook for colleagues
│   ├── DEMO_SCRIPT.md                        # Guided demonstration script
│   ├── IHE_INTEGRATION_STATEMENT.md          # Draft IHE Integration Statement (Phases 0-4)
│   ├── IHE_ITI_PROFILES.md                   # IT Infrastructure profiles reference (ATNA, CT, IUA, PAM, PIX, PDQ)
│   ├── IHE_PROFILES.md                       # Radiology profiles reference (SWF.b, PIR, IOCM, CPI, KIN, BIR, WIA)
│   └── IHE_SWF_MAPPING.md                    # Actor & transaction mapping table
├── orthanc/
│   └── orthanc.json                          # Isolated local Orthanc test PACS configuration
├── public/
│   ├── radflow-logo.svg                      # Browser tab vector favicon
│   └── radflow-wordmark.png                  # RadFlow sidebar brand wordmark logo
├── scripts/
│   └── seed-orthanc.ts                       # Populates Orthanc or internal DIMSE SCP with synthetic DICOM studies
├── server/
│   ├── dicomHub.ts                           # Embedded DICOM DIMSE SCP & SCU (C-ECHO, MWL, MPPS, C-STORE, StgCmt)
│   ├── hl7Engine.ts                          # HL7 v2.5.1 MLLP TCP server/client, validator, ACK builder & DLQ
│   ├── index.ts                              # Fastify REST + SSE server orchestrating DIMSE & MLLP
│   ├── protocols.test.ts                     # Live TCP socket integration tests for DIMSE & MLLP
│   └── syntheticDicom.ts                     # 16-bit synthetic DICOM phantom generator (dcmjs-dimse Dataset)
├── shared/
│   └── domain/
│       ├── ids.ts                            # UUID-derived 2.25.<int> DICOM UID & Accession/Order number generators
│       ├── index.ts                          # Shared domain barrel export
│       ├── persistence.ts                    # State validation & automatic V1 -> V2 schema migration
│       ├── seed.ts                           # Initial fictional patients & studies with SWF.b identifiers
│       ├── transition.ts                     # Pure state machine reducer for all workflow actions
│       ├── types.ts                          # TypeScript domain contracts (Patient, Study, ScheduledStep, PerformedStep)
│       └── workflow.test.ts                  # 11 pure domain & schema migration unit tests
├── src/
│   ├── app/
│   │   ├── engine.ts                         # Engine interface & LocalEngine (in-browser localStorage)
│   │   ├── remoteEngine.ts                   # RemoteEngine (REST + Server-Sent Events live stream)
│   │   └── WorkflowContext.tsx               # React context binding active engine to UI + toast feedback
│   ├── components/
│   │   ├── DicomViewerModal.tsx              # Custom HTML5 Canvas viewer (slices, presets, ruler, slice bookmarks)
│   │   ├── EventInspectorDrawer.tsx          # Explained message breakdown, raw HL7/DICOM wire view & JSON export
│   │   ├── NetworkSettingsPanel.tsx          # Explained server settings & 1-click live protocol test probes
│   │   ├── RadFlowLogo.tsx                   # Sidebar brand logo component
│   │   ├── SequenceDiagram.tsx               # Visual 8-actor IHE sequence diagram
│   │   ├── StudyTable.tsx                    # Searchable, sortable clinical study table
│   │   └── StudyTimeline.tsx                 # 6-stage study progress timeline
│   ├── pages/
│   │   └── App.tsx                           # Main workspace, role switcher, guided demo & 9 screens
│   ├── styles/
│   │   └── main.css                          # Workspace layout & responsive styles
│   ├── ui/                                   # Design system tokens (tokens.css, ui.css) & accessible primitives
│   └── main.tsx                              # React root entrypoint
├── docker-compose.yml                        # Isolated Orthanc PACS container definition
├── index.html                                # Vite HTML shell
├── NEXT_STEPS.md                             # High-level V1 roadmap items
├── package.json                              # Scripts & dependencies
└── tsconfig.json                             # Strict TypeScript configuration
```

---

## 7. Colleague & Developer Guides

- **Interactive HTML Architecture & Clinical Guide (Start Here for New Teammates):** Open [`docs/ARCHITECTURE_AND_CLINICAL_GUIDE.html`](docs/ARCHITECTURE_AND_CLINICAL_GUIDE.html) directly in any web browser for a complete, self-contained visual handbook explaining the clinical pathways, technical workflows, IHE profiles, server architecture, and rationale behind every technical decision.
- **Radiology Profiles Reference:** [`docs/IHE_PROFILES.md`](docs/IHE_PROFILES.md)
- **IT Infrastructure Profiles Reference:** [`docs/IHE_ITI_PROFILES.md`](docs/IHE_ITI_PROFILES.md)
- **Actor & Transaction Mapping:** [`docs/IHE_SWF_MAPPING.md`](docs/IHE_SWF_MAPPING.md)
- **Draft IHE Integration Statement:** [`docs/IHE_INTEGRATION_STATEMENT.md`](docs/IHE_INTEGRATION_STATEMENT.md)
