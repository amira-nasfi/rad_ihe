# ITI profiles for RadFlow (IT Infrastructure framework)

> **Sources:** IHE ITI Technical Framework Volume 1 (Rev. 20.0, Final Text, Aug 2023, HTML at <https://profiles.ihe.net/ITI/TF/Volume1/>) for ATNA, CT, PIX, PDQ, PAM, XDS.b, XCA and BPPC. **IUA** is a *Trial Implementation* supplement (Rev. 2.5, June 18 2026) at <https://profiles.ihe.net/ITI/IUA/>. I read the profile overviews, actor/transaction tables and option tables. I did **not** read the ITI Volume 2 transaction details. Check them before implementing anything.
>
> These profiles complement the Radiology profiles in [IHE_PROFILES.md](IHE_PROFILES.md). **No conformance claim is made.**

## 1. Overview

| Profile | Type | Status in the framework | Fit for RadFlow | Phase |
|---|---|---|---|---|
| **ATNA** – Audit Trail and Node Authentication | Security | Final Text, with RESTful ATNA update | **High** | 6 |
| **CT** – Consistent Time | Infrastructure | Final Text | **Medium–High** (small effort, supports ATNA) | 6 |
| **IUA** – Internet User Authorization | Security (REST) | **Trial Implementation** | **High if** the UI or DICOMweb is exposed | 6 |
| **PAM** – Patient Administration Management | Patient identity | Final Text | **Medium** | 5 |
| **PIX** – Patient Identifier Cross-referencing | Patient identity | Final Text | **Low–Medium** (only with several ID domains) | 5 if needed |
| **PDQ** – Patient Demographics Query | Patient identity | Final Text | **Low–Medium** | optional |
| **BPPC** – Basic Patient Privacy Consents | Privacy | Final Text | **Low** (needs document sharing) | out of scope |
| **XDS.b** – Cross-Enterprise Document Sharing | Document sharing | Final Text | **Low** | out of scope |
| **XCA** – Cross-Community Access | Document sharing | Final Text | **Low** | out of scope |

---

## 2. ATNA – Audit Trail and Node Authentication (ITI TF-1: 9)

**What it is.** ATNA "specifies the foundational elements needed by all forms of secure systems: node authentication, user authentication, event logging (audit), and telecommunications encryption". It is also used to indicate that internal protections such as access control, configuration control and privilege restrictions exist. Many other IHE profiles require or recommend grouping with ATNA actors. RESTful ATNA adds FHIR `AuditEvent` support and a FHIR AuditEvent search, and IUA adds the "STX: HTTPS IUA" option.

**Actors and transactions (Table 9.1-1)**

| Actor | Transactions |
|---|---|
| **Secure Node** | Authenticate Node [ITI-19] (R), Record Audit Event [ITI-20] (R) |
| **Secure Application** | Authenticate Node [ITI-19] (R), Record Audit Event [ITI-20] (R) |
| **Audit Record Repository** | Record Audit Event [ITI-20] (R) |
| **Audit Record Forwarder** | Record Audit Event [ITI-20] (R) |

- A **Secure Node** provides security and privacy services for *everything* on the system: user authentication, secure communications, audit recording and policy enforcement. It must use Authenticate Node for every network connection that may expose private data, and report audit events for all activity-related and transaction-related events.
- A **Secure Application** provides the same services for itself and its grouped IHE actors, and is *not* responsible for its environment (the operating system, for instance).
- A cloud or contractual setup can claim Secure Node status if contractual controls cover the whole stack.

**Options (Table 9.2-1)**
- **STX** (secure transport; at least one required): *No Secure Transport*, *TLS 1.2 Floor using BCP195*, *S/MIME*, *WS-Security*.
- **ATX** (audit transport; at least one for repositories and forwarders): *TLS Syslog*, *UDP Syslog*.
- *FQDN Validation of Server Certificate* (TLS only).
- *Radiology Audit Trail* (RAD TF-3: 5.1): radiology-specific audit events.

**How RadFlow would use it (Phase 6)**
- Run the backend and Orthanc as a Secure Application. Add TLS 1.2+ to DICOM, HL7 (MLLP over TLS) and HTTP. Use mutual certificate authentication.
- Write audit events for patient access, image access, store and query. Forward them to an audit repository over TLS Syslog. This extends V0's in-memory event log into a proper audit trail.
- The Radiology Audit Trail option fits imaging events.
- Tracks with `NEXT_STEPS.md` item 6 (audit retention and access control).

---

## 3. CT – Consistent Time (ITI TF-1: 7)

**What it is.** CT synchronises system clocks across a network, with a **median error under 1 second**, "sufficient for most purposes". It requires **NTP** (RFC 1305). A Time Client without a grouped Time Server may use SNTP. Other infrastructure, security and acquisition profiles depend on a consistent time base. It was originally part of the deprecated Radiology Basic Security profile.

| Actor | Transaction |
|---|---|
| **Time Server** | Maintain Time [ITI-1] (R) |
| **Time Client** | Maintain Time [ITI-1] (R) |

**Options:** Time Server – *Secured NTP*. Time Client – *SNTP*, *Secured NTP*.

**For RadFlow.** Audit timestamps and event ordering across the backend, Orthanc and the modality are only meaningful if the clocks agree. Practically this means running all hosts or containers against one NTP source. It is small effort and prepares for ATNA. XCA, for example, requires grouping with both CT and ATNA.

---

## 4. IUA – Internet User Authorization (ITI Supplement, Trial Implementation, Rev. 2.5)

**What it is.** IUA is an authorisation profile for **HTTP RESTful transactions**, built on **OAuth 2.0**. It identifies the user and the application making a request so the server can make access-control decisions. The older IHE XUA (SOAP) and EUA (in-enterprise) profiles cover other transports. IUA covers only basic authorisation. Consent and policy administration belong to BPPC, and setting up an Authorization Server is outside the profile.

**Actors and transactions (Table 34.1-1)**

| Actor | Transactions |
|---|---|
| **Authorization Client** | Get Access Token [ITI-71] (R), Incorporate Access Token [ITI-72] (R), Get Authorization Server Metadata [ITI-103] (O) |
| **Authorization Server** | Get Access Token [ITI-71] (R), Introspect Token [ITI-102] (O), Get Authorization Server Metadata [ITI-103] (O) |
| **Resource Server** | Incorporate Access Token [ITI-72] (R), Introspect Token [ITI-102] (O), Get Authorization Server Metadata [ITI-103] (O) |

- The client must support the **Authorization Code** and/or **Client Credential** grant types.
- **Options:** *JWT Token*, *SAML Token*, *Token Introspection* (an Authorization Server or Resource Server must support at least one), and *Authorization Server Metadata*.
- With a FHIR server, the client can discover IUA support from the capability statement.

**For RadFlow.** If the React UI and a DICOMweb or FHIR endpoint are exposed, the backend becomes a **Resource Server**, the React app an **Authorization Client**, and an identity provider (such as Keycloak) the **Authorization Server**. Note that IUA is still Trial Implementation, so it may change. It also covers only HTTP, so DICOM and HL7 connections are protected by ATNA/TLS instead.

---

## 5. PAM – Patient Administration Management (ITI TF-1: 14)

**What it is.** PAM defines message exchanges for **patient identity and encounter information**, plus movements inside an acute-care encounter. The framework's use cases include:
- creating a patient with partial data and updating it later;
- a temporary patient ("John Doe") reconciled into a permanent identity;
- merging two identities found to be the same person;
- admit, pre-admit, transfer, correct a wrong transfer, and discharge, including peer systems such as an ADT and an outpatient registration.

| Actor | Transaction |
|---|---|
| **Patient Demographics Supplier / Consumer** | Patient Identity Management [ITI-30] (R) |
| **Patient Encounter Supplier / Consumer** | Patient Encounter Management [ITI-31] (R) |

**Options:**
- *Merge*, *Link/Unlink* (a supplier must support at least one), *Acknowledgement Support*, *Ambulatory Patient Data*.
- Encounter actors: *Inpatient/Outpatient Encounter Management*, *Pending Event Management*, *Advanced Encounter Management*, *Temporary Patient Transfer Tracking*, *Historic Movement*, *Maintain Demographics*.

**For RadFlow.** PAM is the fuller version of the ADT side of RAD-1 and RAD-12. The temporary-patient and merge use cases match the trauma/unidentified-patient scenario that SWF.b and PIR address. Phase 5 (patient merge, ID correction, reconciliation) can follow PAM's *Merge* option and ITI-30.

---

## 6. PIX – Patient Identifier Cross-referencing (ITI TF-1: 5)

**What it is.** PIX lets a **Patient Identifier Cross-reference Manager** hold the identifiers a patient has in different *patient identification domains* (for example a hospital MRN and a regional ID) and answer queries about them. It is meant for enterprises of any size.

| Actor | Transactions |
|---|---|
| **Patient Identity Source** | Patient Identity Feed [ITI-8] (R), Patient Identity Management [ITI-30] (O) |
| **PIX Consumer** | PIX Query [ITI-9] (R), PIX Update Notification [ITI-10] (O) |
| **PIX Manager** | ITI-8 (R), ITI-9 (R), ITI-10 (R), ITI-30 (O) |

**For RadFlow.** Only useful if you model **several patient-ID domains**, for example "Hospital A MRN" and "Imaging centre ID". It fits the SWF.b *Enterprise Identity* option (issuer of Patient ID, Other Patient IDs). With a single ID domain, as in V0, skip it.

---

## 7. PDQ – Patient Demographics Query (ITI TF-1: 8)

**What it is.** PDQ lets applications query a **patient information server** with user-defined search criteria and retrieve the patient's demographics (and optionally visit data) straight into the application.

| Actor | Transactions |
|---|---|
| **Patient Demographics Consumer** | Patient Demographics Query [ITI-21] (R), Patient Demographics and Visit Query [ITI-22] (O) |
| **Patient Demographics Supplier** | ITI-21 (R), ITI-22 (O) |

**Options:** *Patient Demographics and Visit Query*, *Pediatric Demographics* (adds mother's maiden name, home telephone and other matching fields).

**For RadFlow.** It would turn the Patients search into a standards-based query against a "demographics supplier". It is optional and only valuable if registration lives outside RadFlow.

---

## 8. Profiles we will **not** implement

### 8.1 BPPC – Basic Patient Privacy Consents (ITI TF-1: 19)
A **content profile** for recording a patient's acknowledgement of a privacy policy (consent, opt-in/opt-out) as a document. It supports both implied and explicit consent, and policies are identified by Policy Identifiers managed by an XDS Affinity Domain. Actors: **Content Creator** and **Content Consumer** (Share Content). The Content Creator must be grouped with an XDS.b, XDR or XDM document source (and the Consumer with a matching consumer). A Consumer must also support XDS-SD, because of the common practice of capturing wet signatures. It is only meaningful with document sharing, and IHE does not write the policies. **Skip.**

### 8.2 XDS.b – Cross-Enterprise Document Sharing (ITI TF-1: 10)
Registers and shares patient health documents **across enterprises** in an **XDS Affinity Domain** (a group of organisations sharing policies and infrastructure, such as a regional or national record).
- Actors: **Document Source**, **Document Repository**, **Document Registry**, **Document Consumer**, **Patient Identity Source**.
- Key transactions: Provide and Register Document Set-b [ITI-41], Register Document Set-b [ITI-42], Registry Stored Query [ITI-18], Retrieve Document Set [ITI-43], Patient Identity Feed [ITI-8/44].
- The imaging flavour is **XDS-I.b** (RAD TF-1: 18).

Cross-enterprise exchange, outside RadFlow's departmental scope. **Skip.**

### 8.3 XCA – Cross-Community Access (ITI TF-1: 18)
Queries and retrieves patient data held by **other communities**, each identified by a `homeCommunityId`.
- Actors: **Initiating Gateway** and **Responding Gateway**.
- Transactions: Cross Gateway Query [ITI-38] and Cross Gateway Retrieve [ITI-39].
- Both gateways must be grouped with **CT** (Time Client) and **ATNA**.
- The imaging flavour is **XCA-I** (RAD TF-1: 2.3.27).

**Skip.**

---

## 9. Recommended selection and plan impact

| Phase | ITI profiles | Work |
|---|---|---|
| **5 – Workflow model** | **PAM** (Merge option, ITI-30); **PIX** only if multi-domain | Patient merge, ID correction, temporary patient reconciliation |
| **6 – Security** | **CT** → **ATNA** → **IUA** | NTP across hosts; TLS on all channels, audit events over TLS Syslog, mutual auth; OAuth 2.0 via an authorization server for the web/DICOMweb layer |
| **Optional** | **PDQ** | Demographics lookup |
| **Out of scope** | **BPPC, XDS.b, XCA** | Cross-enterprise sharing and consent documents |

> **Reminder:** the profiles describe interoperability mechanisms. They do **not** make RadFlow safe for clinical use. `NEXT_STEPS.md` item 6 (privacy, access control, audit retention, reliability, regulation) still applies.

## 10. Caveats
- I only read Volume 1 (profile overviews and tables) and the IUA supplement. Message-level requirements in ITI TF-2 and TF-3 must be read in full before implementation.
- The framework text is Final Text Rev. 20.0 (2023). Check <https://profiles.ihe.net/ITI/> for later revisions.
- IUA is Trial Implementation and may change after Connectathon testing.
