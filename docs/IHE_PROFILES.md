# IHE profiles for RadFlow V1

> **Source:** IHE Radiology Technical Framework (RAD TF) **Rev. 23.0, Final Text 2025-08-08**. I read Volume 1 (Integration Profiles) and Volume 2 (Transactions) from <https://profiles.ihe.net/RAD/>, which links to the PDFs on ihe.net. Section numbers like "RAD TF-1: 34.1" point into those volumes.
>
> **Status:** this is a study and planning document. RadFlow makes **no conformance claim**. IHE does not certify products. Conformance means publishing an *Integration Statement* and passing interoperability testing (RAD TF-1, 2.4).

---

## 1. Summary: what we will use

| Priority | Profile | Why | Phase in `implementation_plan.md` |
|---|---|---|---|
| **Core** | **SWF.b** – Scheduled Workflow.b (RAD TF-1: 34) | Covers the full order → schedule → acquire → store → view chain that RadFlow already simulates. It also includes the patient-reconciliation behaviour of PIR (see §3). | 2, 3, 4 |
| **Reference** | **SWF** (legacy, RAD TF-1: 3) and **PIR** (RAD TF-1: 4) | Read as background. We implement SWF.b, which supersedes the HL7 v2.3.1 style. PIR is useful for the identity-mismatch scenario. | 5 |
| **Later (optional)** | **IOCM** (28) | Fits RadFlow's rejection and "wrong worklist entry" scenarios. | 5 |
| **Later (optional)** | **CPI** (5), **KIN** (8), **BIR** (26) | Viewer features (consistent presentation, key-image notes, basic review). | after 5 |
| **Later (optional)** | **WIA** (42) | Web image access (WADO-RS / QIDO-RS). A natural fit for a React viewer backed by Orthanc. | 5 |
| **Out of scope** | CHG, RWF, SINR, ED, PDI, XDS-I.b, MAMMO, REM, etc. | Billing, reporting, media exchange and cross-enterprise sharing. They are not part of V1 or the educational goal. | – |

The rest of this document explains each profile.

---

## 2. Core profile: SWF.b (Scheduled Workflow.b)

**What it is.** SWF.b "establishes the continuity and integrity of basic departmental imaging data". It keeps patient and order information consistent across systems, drives the scheduling and acquisition procedure steps, and lets the department tell whether images from a performed procedure step have been stored and are available for later steps such as reporting. It also adds the patient-reconciliation features (trauma / unidentified patient) that were a separate profile in the original SWF (RAD TF-1: 34 intro).

Its main features (RAD TF-1: 34.4):
- patient management
- order management
- bridging HL7 orders into DICOM worklists
- acquisition of DICOM data with the right structure and identifiers
- handling routine exceptions: emergency procedures performed before they are formally ordered, and unknown or mis-selected patients

Compared with legacy SWF, SWF.b requires **HL7 v2.5.1** message semantics (SWF used v2.3.1). The framework states they are semantically equivalent, with field mappings in RAD TF-2x Appendix N.

### 2.1 Actors (RAD TF-1: 34.1, Table 34.1-1)

| IHE actor | Real-world role | RadFlow module |
|---|---|---|
| **ADT Patient Registration** | Patient demographics and encounters (HIS/registration) | Patients |
| **Order Placer** | Creates imaging orders (EHR/CPOE) | Orders |
| **Department System Scheduler / Order Filler (DSS/OF)** | The RIS. Schedules the procedure, owns the worklist, tracks status | Schedule |
| **Acquisition Modality** | CT/MR/XR device. Queries the worklist, performs the exam, sends images | Modality |
| **Image Manager / Image Archive** | PACS. Stores and manages images, answers queries | PACS |
| **Performed Procedure Step Manager (PPSM)** | Forwards modality PPS messages to the DSS/OF and the Image Manager. It is grouped with the Order Filler and the Image Manager, and must be possible to disable by configuration (34.1.1.5). | internal to the backend |
| **Image Display** | Viewer that queries and retrieves images | PACS viewer |
| **Evidence Creator** | Workstation or CAD that produces secondary objects (key images, presentation states, etc.) | optional, not in V1 |

Required groupings (Table 34.3-1): DSS/OF is grouped with the PPS Manager. Image Manager is grouped with Image Archive and the PPS Manager.

### 2.2 Transactions

"R" is required, "O" is optional, per Table 34.1-1 and Volume 2. The standard column shows what the transaction rides on.

| ID | Name | From → To | Standard | Opt. | What it does | RadFlow V0 equivalent |
|---|---|---|---|---|---|---|
| **RAD-1** | Patient Registration | ADT → Order Placer, DSS/OF | HL7 v2 ADT | R | Sends demographics and encounter data captured at registration | "Patient registration" event |
| **RAD-12** | Patient Update | ADT → Order Placer, DSS/OF, Image Manager | HL7 v2 ADT | R | Demographic, ID, location and **merge** changes | not implemented |
| **RAD-2** | Placer Order Management | Order Placer → DSS/OF | HL7 v2 ORM/OMG | R | New order or cancel. In 2.5.1 mode it can also change an order | "Imaging order" event |
| **RAD-3** | Filler Order Management | DSS/OF → Order Placer | HL7 v2 ORM/OMG | R | The filler tells the placer about created and cancelled orders and their status. A placer order maps 1:1 to a filler order. | not modelled |
| **RAD-4** | Procedure Scheduled | DSS/OF → Image Manager | HL7 v2 ORM/OMI | R | Tells the PACS a procedure is scheduled, so it can create the requested-procedure context and prefetch | V0 "Appointment scheduled" (see §5) |
| **RAD-13** | Procedure Update | DSS/OF → Image Manager | HL7 v2 ORM/OMI | R | Changes to a scheduled procedure, referenced by Study Instance UID | not implemented |
| **RAD-5** | Query Modality Worklist | Modality → DSS/OF | DICOM MWL (C-FIND) | R | The modality queries scheduled procedure steps. *MWL is DICOM, never HL7.* | "Modality Worklist query" |
| **RAD-6** | Modality Procedure Step In Progress | Modality → PPSM → DSS/OF, Image Manager | DICOM MPPS (N-CREATE) | R | The exam has started | "MPPS in progress" |
| **RAD-7** | Modality Procedure Step Completed/Discontinued | Modality → PPSM → DSS/OF, Image Manager | DICOM MPPS (N-SET) | R | The exam is completed or discontinued. It does not mean the images are stored. | "MPPS completed" |
| **RAD-8** | Modality Images Stored | Modality → Image Archive | DICOM C-STORE | R | Sends the acquired instances to the PACS | "C-STORE image stored" |
| **RAD-10** | Storage Commitment | Modality / Evidence Creator ↔ Image Manager | DICOM Storage Commitment Push (N-ACTION / N-EVENT-REPORT) | R | The archive formally accepts responsibility for the stored instances | **missing in V0** |
| **RAD-11** | Image Availability Query | DSS/OF → Image Manager | DICOM Query/Retrieve (C-FIND) | O (R for the Image Manager) | The RIS checks whether the images listed in a PPS are available | not implemented |
| **RAD-14** | Query Images | Image Display → Image Manager | DICOM Q/R (C-FIND) | R | The viewer searches for studies, series and images | internal in V0 |
| **RAD-16** | Retrieve Images | Image Display → Image Manager | DICOM C-MOVE/C-GET + storage | R | The viewer fetches the images | "Synthetic study retrieved" (internal) |
| **RAD-18** | Creator Images Stored | Evidence Creator → Image Manager | DICOM C-STORE | R (Evidence Creator) | Stores secondary evidence objects | out of scope for now |
| **RAD-20 / RAD-21** | Creator Procedure Step In Progress / Completed | Evidence Creator → PPSM → DSS/OF, Image Manager | DICOM MPPS | O (option) | PPS for post-acquisition work | out of scope for now |
| **RAD-42** | Performed Work Status Update | various → DSS/OF, Image Manager | (see RAD TF-2: 4.42) | O (Receive option) | Lets the Order Filler and Image Manager monitor work managed by other systems (used by RWF, PWF, CHG) | not planned |
| **RAD-48** | Appointment Notification | DSS/OF → Order Placer | HL7 v2 | O | Tells the placer an exam was scheduled, rescheduled or cancelled | not modelled |
| **RAD-49** | Instance Availability Notification | Image Manager → DSS/OF | DICOM | O | The archive notifies actors that newly stored instances are available | not planned |

> In RadFlow V0, the Retrieve step (RAD-16) and the Image Availability step (RAD-11) are simulated internally. In V1 they become real DICOM operations against Orthanc.

### 2.3 Options (RAD TF-1: 34.2)

| Option | Actors | Meaning | Recommendation |
|---|---|---|---|
| **Patient Based Worklist Query** / **Broad Worklist Query** | Acquisition Modality | At least one is required. Patient-based queries use the patient ID, while broad queries filter by modality, date and so on. | **Support both**. Broad matches our current `query` action. |
| **Departmental Appointment Notification** | Order Placer, DSS/OF | Enables RAD-48 | Optional, later |
| **Image Availability** | DSS/OF | Enables RAD-11 | Recommended in Phase 5 |
| **PPS Exception Management** | Modality, DSS/OF, Image Manager, Evidence Creator | Advanced PPS exception handling (discontinued, wrong patient) | Phase 5 |
| **Modality Group Case** | Acquisition Modality | One PPS covers several scheduled steps | No |
| **Assisted Acquisition Protocol Setting** | Acquisition Modality | Protocol is chosen from worklist procedure codes | No |
| **Billing and Material Management** | Acquisition Modality, DSS/OF | Billing and consumables in the PPS | No |
| **Creator Performed Procedure Step** | Evidence Creator | Enables RAD-20/21 | No |
| **Availability of PPS-Referenced Instances** | DSS/OF, Image Manager | Enables RAD-49 | Optional |
| **Performed Work Status Update – Receive** | DSS/OF, Image Manager | Receives RAD-42 | No |
| **Enterprise Identity** | all imaging actors | Institution, Patient ID issuer and Accession Number issuer qualifiers, plus Other Patient IDs | Optional, but it fits the Phase 0 identifier model |

### 2.4 Data model concepts (RAD TF-1: 34.4.1)

SWF.b merges the HL7 and DICOM models:
- **Patient → Placer Order → Filler Order (= DICOM Imaging Service Request) → Requested Procedure → Scheduled Procedure Step(s)**
- The HL7 Filler Order **is** the DICOM Imaging Service Request. A Placer Order maps 1:1 to a Filler Order.
- The **Accession Number** (0008,0050) ties the HL7 order to DICOM images.
- Each acquisition creates a **Performed Procedure Step** (MPPS). Images and other instances reference the **Study Instance UID**.

This is why Phase 0 of the plan adds Accession Number, placer and filler order numbers, Study Instance UID, and multiple procedure steps per order. V0's single `Study` object conflates all of these.

---

## 3. Patient Information Reconciliation (PIR, RAD TF-1: 4)

**What it is.** PIR extends SWF with a way to match images, reports and other evidence acquired for a **misidentified or unidentified patient** (for example a trauma case) with the patient's record. Images can be acquired and read at once. Later, when the official registration and order arrive in the ADT, Order Placer and Order Filler, the information is matched with the acquired images. PIR also lets the **Image Manager and Report Manager receive patient-update messages**, which they do not in legacy SWF.

**Actors and transactions.** PIR adds **RAD-12 Patient Update** and **RAD-13 Procedure Update** for the ADT, Order Placer, DSS/OF, Image Manager and Report Manager. Those two transactions are also in the SWF.b table above. PIR needs a Report Manager, which is part of the reporting profiles.

**For RadFlow.** SWF.b already includes this behaviour. Its trauma-case use cases are the real-world version of V0's injected "identity mismatch". Phase 5 will implement RAD-12 and RAD-13: patient merge, ID correction and reconciliation. No separate PIR claim is planned.

---

## 4. Optional and later profiles

| Profile | Official summary | Possible use in RadFlow |
|---|---|---|
| **IOCM** – Imaging Object Change Management (RAD TF-1: 28) | One actor tells others about local changes to imaging objects: rejection for quality or safety, correction of a wrong worklist selection, expiration for retention | The "wrong patient or worklist entry" and cancellation scenarios in Phase 5 |
| **CPI** – Consistent Presentation of Images (5) | Consistent display of greyscale images and presentation state (annotations, shutters, flip/rotate, zoom), plus the Grayscale Standard Display Function | Viewer zoom and contrast, which already exist in the SVG viewer |
| **KIN** – Key Image Note (8) | Mark images as significant with a titled note managed with the study | Possible viewer feature |
| **BIR** – Basic Image Review (26) | Baseline display functions for simple review by ordering physicians | Viewer requirements checklist |
| **WIA** – Web-based Image Access (42) | Image sharing and interactive viewing using RESTful services (WADO-RS and QIDO-RS) | Natural fit for a React viewer talking to Orthanc's DICOMweb |
| **IID** – Invoke Image Display (2.3.33) | A non-image-aware system such as an EHR or RIS asks an image-aware system to display studies | Possible "open in viewer" link from Orders |
| **SOLE**, **RAM** | Operational logging and reject analysis (both Trial Implementation) | Only as study material |

**Not planned:** Charge Posting (CHG), Reporting Workflow (RWF), Simple Image and Numeric Report (SINR), Evidence Documents (ED), Portable Data for Imaging (PDI), Presentation of Grouped Procedures (PGP), XDS-I.b / XCA-I / XDR-I (cross-enterprise exchange), MAMMO/DBT/NMI/REM and the AI profiles. The V1 scope is only the departmental order-to-archive-to-display path. Post-Processing Workflow (PWF) is deprecated and replaced by PAWF, which is still Trial Implementation.

**Related IT Infrastructure profiles (separate framework).** Phase 6 would use **ATNA** (Audit Trail and Node Authentication) for audit and node security, and possibly **CT** (Consistent Time). They are not Radiology profiles. The old Radiology "Basic Security" profile has been superseded by ATNA (RAD TF-1: 2.3.8). They are not reviewed here and should be checked on the ITI site first.

---

## 5. What this means for the current docs and code

1. **Correct `IHE_SWF_MAPPING.md`.** It says the scheduling notification goes *Order Filler → Acquisition Modality*. In the framework, **RAD-4 Procedure Scheduled goes from the DSS/OF to the Image Manager** (and Report Manager). The modality gets its information through RAD-5 (worklist query). The optional RAD-48 goes to the Order Placer.
2. **MPPS routing.** The modality sends RAD-6/7 to the **PPS Manager**, which forwards to the DSS/OF *and* the Image Manager. V0 only sends to the Order Filler.
3. **Add Storage Commitment (RAD-10).** SWF.b requires it. In V0, "ARCHIVED" is set right after C-STORE. The compliant sequence is C-STORE (RAD-8), then Storage Commitment (RAD-10), then archived.
4. **Real retrieval.** RAD-14 (Query Images) and RAD-16 (Retrieve Images) are required for Image Display and Image Manager.
5. **Patient and order updates.** RAD-12 (Patient Update), RAD-13 (Procedure Update) and RAD-3 (Filler Order Management, including cancellation) are required SWF.b transactions that V0 does not have.
6. **Use HL7 v2.5.1** as the target message version.
7. **Pick the actors RadFlow plays.** For a full simulator these are DSS/OF + PPS Manager, Image Manager/Archive (via Orthanc), Acquisition Modality (simulated, or driven with DCMTK), Order Placer, ADT and Image Display. Document the choice in the Integration Statement.

---

## 6. Caveats

- I read the profile definitions, actor tables and transaction scopes directly from the 2025-08-08 Final Text. Message-level detail (HL7 segment requirements, DICOM attribute tables, optionality of individual fields) is in RAD TF-2 and RAD TF-2x and **must be read in full** before implementing.
- RAD-11, RAD-14, RAD-16 and RAD-42 are summarised from their scope sections and referenced standards. Check the exact message details in Volume 2 before building them.
- Profile status can change. IHE publishes updates at <https://profiles.ihe.net/RAD/>, and some profiles listed as Trial Implementation may have changed.
- Nothing here is a conformance claim.

---

## 7. Other "classic" IHE profiles (IT Infrastructure, ITI)

These come from the **IT Infrastructure (ITI) Technical Framework**, not from Radiology. The descriptions come from a web summary of the IHE site. I have **not** read the ITI Technical Framework volumes, so check actors, transactions and options on <https://profiles.ihe.net> before relying on them.

| Profile | What it does | Relevance to RadFlow | When |
|---|---|---|---|
| **ATNA** – Audit Trail and Node Authentication | TLS-secured communication, node authentication and standard audit logging of access to patient data | **High.** This is the standard route for Phase 6 (audit, secure DICOM and HL7 transport). It also replaces the old Radiology Basic Security profile. | Phase 6 |
| **CT** – Consistent Time | Synchronised clocks across systems so event and audit timestamps are comparable | **Medium.** Needed for meaningful audit and event ordering across the backend, Orthanc and the modality. | Phase 6 |
| **PAM** – Patient Administration Management | Patient identity lifecycle, encounters and ADT workflows | **Medium.** A more complete version of the ADT side of RAD-1 and RAD-12 (admit, transfer, merge). | Phase 5 |
| **PIX** – Patient Identifier Cross-referencing | Cross-references a patient's IDs across ID domains (e.g. hospital MRN ↔ regional ID) | **Medium.** Pairs with the Enterprise Identity option and patient merge. Only useful with several ID domains. | Phase 5, if multi-domain |
| **PDQ** – Patient Demographics Query | Look up a patient by demographics (name, birth date, sex) | **Low to medium.** Could replace the Patients search with a "demographics supplier". | Optional |
| **IUA** – Internet User Authority | RESTful authentication and authorisation (OAuth 2.0, JWT) for web and mobile | **High if** the React UI and DICOMweb/WIA are exposed. Fits the access-control work in Phase 6. | Phase 6 |
| **BPPC** – Basic Patient Privacy Consents | Records and enforces patient privacy consents | **Low.** Only for cross-enterprise sharing. | Out of scope |
| **XDS.b** – Cross-Enterprise Document Sharing | Registers and shares documents between enterprises in an XDS Affinity Domain | **Low.** Imaging side is XDS-I.b in Radiology (RAD TF-1: 18). It is a cross-enterprise concern, not departmental. | Out of scope |
| **XCA** – Cross-Community Access | Gateway-to-gateway queries between communities | **Low.** Imaging side is XCA-I (RAD TF-1: 2.3.27). | Out of scope |

### Updated overall selection

| Group | Profiles |
|---|---|
| **Core (V1 target)** | SWF.b |
| **Phase 5 add-ons** | IOCM, PAM, PIX (if multi-domain), WIA |
| **Phase 6 security** | ATNA, CT, IUA |
| **Viewer extras** | CPI, KIN, BIR, IID |
| **Out of scope** | XDS.b / XDS-I.b / XCA / XCA-I, BPPC, CHG, RWF, SINR, ED, PDI, MAMMO, REM, AI profiles |

The Radiology-side "classics" not already in sections 2-4 (for example ARI, SINR, ED, PDI, TCE, MAMMO, NMI, REM, PERF) are listed in RAD TF-1 section 2.3. They are all out of scope for the departmental order-to-archive-to-display path.
