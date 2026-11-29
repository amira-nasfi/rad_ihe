# Séries CT et IRM autorisées

Deux échantillons publics réels ont été importés dans cette session : CT thoracique 512 × 512, depuis cornerstonejs/dicomParser, et MR 64 × 64, depuis pydicom. Une coupe originale par modalité, sous licence MIT des dépôts sources. Les licences, provenances et fichiers sources restent dans `.radflow-data/`. Les pixels ont été contrôlés visuellement et le CT archivé comparé aux pixels source par SHA-256.

Ces échantillons ne représentent pas des séries ou examens complets. Leur provenance déclare explicitement `sampleOnly: true`, `completeSeries: false`, `expectedInstances: 1`. Le chemin d’import des séries complètes conserve ses contrôles et son minimum de deux instances. Aucun duplicata de coupe ni pixel synthétique ne remplace une coupe absente.

Sources :

- CT : https://github.com/cornerstonejs/dicomParser/blob/master/testImages/CT1_UNC.explicit_little_endian.dcm
- MR : https://github.com/pydicom/pydicom/blob/main/src/pydicom/data/test_files/MR_small.dcm

## Préparation reproductible

Utiliser un dossier contenant exactement une série CT et un autre contenant une série MR. Il faut au moins deux instances, le nombre exact de la série source et une provenance vérifiable. Les données doivent déjà être désidentifiées et autorisées pour cette démonstration.

Pour chaque série, copier `docs/provenance.example.json` vers un fichier local, remplir source, URL de la collection, licence, citation, nombre d'instances et attestations. Les valeurs `false` de l'exemple sont intentionnelles : elles empêchent un import non vérifié.

```powershell
npm run data:import -- "C:\demo-data\CT-series" "C:\demo-data\ct-provenance.json"
npm run data:import -- "C:\demo-data\MR-series" "C:\demo-data\mr-provenance.json"
```

Ces commandes sont identiques sous Linux avec des chemins Linux. L'import affiche l'identifiant de la source, sa modalité et son nombre d'instances. Relancer sur les mêmes octets ne crée pas une deuxième source.

## Contrôles effectués dans le code

- Modalité CT ou MR, SOP Classes classiques, UIDs, unicité des SOP Instance UIDs et cohérence patient/étude/série/dimensions.
- Pixels monochromes 8 ou 16 bits, géométrie de coupe, syntaxe Implicit ou Explicit VR Little Endian non compressée.
- Nombre exact d'instances annoncé par la provenance. Ce contrôle dépend de la vérification de complétude faite à la source ; le logiciel ne peut pas déduire seul les coupes absentes.
- Rejet de `BurnedInAnnotation=YES`. Une inspection visuelle de toutes les images reste obligatoire : l'absence de ce tag ne prouve pas l'absence d'identifiants incrustés.
- Rejet des images avec SourceImageSequence / ReferencedImageSequence : le remappage des références entre images dérivées n'est pas encore pris en charge.

L'association à une prescription crée une copie avec de nouveaux Study/Series/SOP/Frame of Reference UIDs, l'identité fictive, l'Accession Number et les identifiants de procédure du workflow. Une liste de tags autorisés conserve les pixels, la géométrie et les paramètres de rescale ; les tags privés et les textes source sont exclus. Cette procédure limitée ne constitue pas une certification de désidentification PS3.15.

Les sources, empreintes SHA-256, copies et manifestes restent sous `.radflow-data/`, ignoré par Git. La copie préparée est réutilisée lors des reprises, avec les mêmes SOP Instance UIDs. Les fichiers sources ne sont jamais supprimés automatiquement.

## Source publique éventuelle

[TCIA](https://www.cancerimagingarchive.net/) permet de rechercher des acquisitions publiques. Choisir une collection et vérifier sa page **Data Access**, ses conditions et sa citation avant tout téléchargement. Les conditions varient selon la collection ; aucun téléchargement ou droit de redistribution n'est présumé ici. Une série locale déjà autorisée convient également.

Les formats compressés, Enhanced CT/MR, multiframe, couleur et séries dérivées avec références doivent être préparés par un outil adapté avant l'import. Ils ne déclenchent jamais de génération de pixels de remplacement.
