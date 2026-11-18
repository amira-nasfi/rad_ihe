# Educational actor and operation mapping

RadFlow is inspired by the ordering, scheduling, acquisition, storage and viewing pathway described by [IHE Scheduled Workflow](https://wiki.ihe.net/index.php/Scheduled_Workflow). The official [IHE Radiology framework](https://profiles.ihe.net/RAD/) is the authoritative starting point for implementation. This teaching app makes no claim of coverage, conformance or certification and deliberately omits official transaction identifiers.

| Module | Actor / function | Simulated exchange |
|---|---|---|
| Patients | ADT / Patient Registration | Identity registration; JSON ADT-style example |
| Orders | Order Placer | Request to Order Filler; JSON ORM-style example |
| Schedule | Department System Scheduler / Order Filler | Assign appointment and device; simplified HL7 v2-style notification |
| Modality query | Acquisition Modality → Order Filler | DICOM MWL query, conceptually C-FIND, returning scheduled entries |
| Acquisition start / completion | Acquisition Modality → Order Filler | MPPS in-progress / completed; conceptual N-CREATE / N-SET |
| Send to PACS | Acquisition Modality → Image Manager / Image Archive | Separate DICOM C-STORE approximation |
| Viewer | Image Archive → Image Display | Internal synthetic retrieval, no real DICOM retrieval protocol |

MWL is a DICOM query, never an HL7 message. MPPS updates procedure-step status; completed MPPS does not mean image storage succeeded. The app preserves ACQUIRED until the separate storage action succeeds. The single Order Filler recipient for MPPS is a teaching simplification; this app does not model all real actor notifications or actor groupings.

Each event contains a timestamp, sender, recipient, operation, protocol, status, optional study ID and JSON payload. Every payload is labeled simulated. No HL7 MLLP transport, DICOM association, network service, SOP instance or real clinical image exists. The SVG is created by a local drawing, not a scanner.

Mismatch failure is an internal identity verification simulation before MPPS start. PACS failure is an injected unsuccessful storage operation. Resolution retains the failed audit event and permits retry. Reset intentionally clears this local audit history for repeatable teaching.

IHE conformance requires selecting official actors, transactions and options, implementing the relevant standards and message semantics, publishing appropriate statements and performing interoperability testing. A visual workflow and plausible event names do not establish conformance. This app omits many requirements, including detailed procedure-step modeling, identifier reconciliation, storage commitment and real image query/retrieve.
