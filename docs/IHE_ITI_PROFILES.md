# Extensions ITI pédagogiques

Référence : [IHE ITI](https://profiles.ihe.net/ITI/). Voir la [matrice](IHE_MATRIX.md).

- Consistent Time : aucun paquet NTP ; ntpExecuted=false et aucune dérive mesurée.
- ATNA : journaux locaux XML/FHIR, sans mTLS ni livraison syslog à un Audit Record Repository.
- IUA : JWT HMAC de démonstration ; émission libre de rôles locaux, sans fournisseur OAuth conforme.
- PIX/PDQ : index patient et recherche REST maison ; ITI-9/ITI-21 ne sont pas exécutées.
- PAM : admission/mise à jour/fusion limitées ; la réconciliation d'archive après imagerie reste absente.
