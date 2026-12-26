# ParlNote

[English](README.md) · [简体中文](README.zh-CN.md) · **Français**

ParlNote est une application web dédiée à la pratique orale du français, de l’anglais, du mandarin, du japonais et du coréen. Elle transcrit en temps réel les réponses des élèves. L’enseignant peut vérifier la transcription au fil de l’échange, puis corriger les erreurs de langue et proposer d’autres formulations. Il peut ensuite réunir les réponses et ses annotations dans une fiche de révision au format PDF.

![ParlNote affiche les corrections grammaticales dans la transcription et une proposition de reformulation sous la phrase d’origine](image.png)

## Trois façons d’annoter une réponse

ParlNote distingue les erreurs de transcription des erreurs de langue. Les trois types de modification se font à partir de la transcription elle-même.

| Modification | Quand l’utiliser | Exemple |
| --- | --- | --- |
| **Édition directe** (*Track changes* désactivé) | La reconnaissance vocale a mal interprété un mot. Vous pouvez le rectifier sans attribuer l’erreur à l’élève. | L’élève a dit *Lyon*, mais la transcription indique *Lille*. Remplacez *Lille* par *Lyon*. |
| **Correction** (*Track changes* activé) | L’élève a fait une erreur de grammaire ou de vocabulaire. Les mots supprimés apparaissent en rouge et sont barrés. Les ajouts apparaissent en vert. | *Je vais à le cinéma.* → *Je vais au cinéma.* |
| **Reformulation** (*Track changes* activé) | Vous souhaitez proposer une autre façon d’exprimer la même idée. Sélectionnez un passage et tapez votre texte à la place. La reformulation apparaît en vert sous ce passage et les corrections précédentes sont conservées. | *J’ai beaucoup aimé le film.* → *Le film m’a beaucoup plu.* |

## Lancer l’application en local

Utilisez Node.js 22 ou 24, npm et la version de Chrome pour ordinateur. Exécutez les commandes suivantes à la racine du projet.

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Ouvrez dans Chrome l’adresse locale indiquée par Vite. Une fois les dépendances installées, seule la deuxième commande est nécessaire. Sur une page vierge, cliquez sur **Try example** pour parcourir plusieurs exemples de consignes et de transcriptions annotées sans utiliser de microphone.

## Utiliser ParlNote en cours

1. **Ajouter une question et recueillir une réponse.** Saisissez ou collez éventuellement une consigne dans le bloc repliable **Question** au-dessus de la transcription. Choisissez la langue à transcrire, par exemple **French (France)**, puis lancez l’enregistrement (`R`) ou tapez la réponse au clavier. Les nouvelles phrases s’ajoutent à la fin du texte et les fragments d’une autre langue sont filtrés automatiquement. Vous pouvez modifier les passages précédents pendant l’enregistrement.
2. **Suivre les corrections.** Mettez l’enregistrement en pause (`R`) après la dictée pour activer automatiquement **Track changes**, ou activez **Track changes** (`T`) manuellement après une saisie. Modifiez directement le texte : les mots barrés en rouge sont protégés, et effacer une sélection avant de taper enregistre une correction. Désactivez **Track changes** pour rectifier la transcription sans marquer d’erreur (modifier un passage annoté efface ses annotations ; **Undo** les rétablit). Vous pouvez reprendre l’enregistrement à tout moment.
3. **Proposer une reformulation.** Avec **Track changes** activé, sélectionnez un passage et commencez à taper. La fenêtre affiche la sélection et votre proposition. Appuyez sur `Entrée` ou cliquez sur **Done** pour enregistrer, ou sur `Échap` pour annuler. Sélectionner un passage qui chevauche une reformulation existante permet de la modifier sur place et d’étendre le surlignage si la sélection est plus large. Cliquez sur la proposition en vert pour la modifier ou effacez son contenu pour la supprimer.
4. **Prévisualiser les annotations.** Activez **Preview** (`P`) pour afficher une version en lecture seule du texte révisé, puis activez **Show markup** (`M`) pour basculer entre le texte final propre et les corrections et reformulations. Désactivez **Preview** pour reprendre l’édition. Un compteur de mots s’affiche en bas de la feuille.
5. **Changer de question.** Utilisez **Previous page** / **Next page** (`←` / `→`) pour parcourir les questions existantes, et **New page** (`N`) dans la barre d’enregistrement pour ajouter une question vierge à la fin. Chaque question conserve sa consigne, sa transcription, ses annotations et son historique d’annulation.
6. **Exporter la fiche de révision.** Cliquez sur **Export PDF**, puis choisissez « Enregistrer au format PDF » dans la boîte de dialogue d’impression de Chrome. La fiche réunit toutes les questions qui contiennent une consigne ou du texte, avec leurs corrections, leurs reformulations et le texte final propre. Si un enregistrement est en cours, ParlNote le met en pause et attend les derniers mots avant d’ouvrir la boîte de dialogue. Pour une impression au format A4, désactivez les en-têtes et les pieds de page du navigateur.

### Raccourcis clavier

Hors des champs de texte (appuyez sur `Échap` pour en quitter un), des raccourcis directs sont disponibles : `R` démarrer/mettre en pause, `T` **Track changes**, `P` **Preview**, `M` **Show markup**, `N` **New page**, `←` / `→` page précédente/suivante, `Q` champ **Question**, `A` champ **Transcript**, `H` **History** et `?` ouvrir la liste des **Keyboard shortcuts** en pied de page.

## Transcrire un cours en ligne

ParlNote peut écouter une réunion au lieu de votre microphone. L’élève rejoint la réunion comme d’habitude et n’a rien à installer.

| Source audio | Ce qui est transcrit |
| --- | --- |
| **Microphone** | Votre microphone. C’est la source par défaut. |
| **Meeting Audio** | Une seule application, comme Zoom, Teams ou Tencent Meeting. |
| **Browser Tab** | Un seul onglet, pour Google Meet et les autres réunions dans le navigateur. |
| **System Audio** | Tout ce que l’ordinateur diffuse, y compris les notifications et la musique. À utiliser si les autres sources ne fonctionnent pas. |

1. Assurez-vous que tous les participants acceptent la transcription.
2. Choisissez la source à côté du bouton d’enregistrement, puis cliquez sur **Start recording**.
3. Dans la boîte de dialogue de Chrome, choisissez la réunion et activez le partage de l’audio. Les barres à côté du chronomètre bougent dès qu’un son arrive.
4. **Pause** interrompt la transcription, mais la réunion reste partagée : **Resume** et la question suivante ne redemandent rien. **Stop sharing** met fin au partage.

Il faut une version récente de Chrome sous macOS 15 ou ultérieur, ou sous Windows 11. Sur Mac, autorisez d’abord Chrome dans **Réglages Système**, **Confidentialité et sécurité**, à la rubrique consacrée à l’enregistrement de l’écran et de l’audio du système, puis redémarrez-le. Aucun essai n’a encore été fait avec de vraies réunions sous macOS et Windows. La page [Transcribing a meeting](MEETING_AUDIO.md) (en anglais) décrit les limites, les solutions aux problèmes courants et les essais à réaliser.

## Reconnaissance vocale et confidentialité

ParlNote utilise l’API Web Speech du navigateur et ne conserve aucun enregistrement audio. L’image que Chrome partage avec le son d’une réunion n’est jamais affichée ni conservée. La saisie au clavier reste disponible même si la reconnaissance vocale ne fonctionne pas sur votre appareil.

- **On-device only** est le mode par défaut. Au premier enregistrement, le module linguistique est installé automatiquement si nécessaire et disponible. Attendez que le bouton d’enregistrement affiche le symbole de pause avant de parler.
- **Browser service** est facultatif. Si vous activez cette option, le navigateur peut transmettre le son à son fournisseur de services de reconnaissance vocale, y compris celui d’une réunion partagée.

## Sessions locales et reprise

Cliquez sur le titre pour renommer la session. **New Session** enregistre la séance en cours et en ouvre une nouvelle. **History** (`H`) classe les sessions par date de modification, de la plus récente à la plus ancienne. Vous pouvez les ouvrir, les renommer, supprimer plusieurs sessions ou tout effacer (**Clear all**) après confirmation. Une session passe à **Completed** lorsque toutes ses questions sont en mode **Preview** ; désactivez **Preview** pour reprendre le travail.

ParlNote enregistre les modifications dans IndexedDB environ 700 ms après la dernière frappe et à intervalles réguliers pendant une saisie continue. Une sauvegarde est aussi demandée lors des changements de page ou de session, de la prévisualisation, de l’exportation et du passage en arrière-plan. Attendez **Saved** avant de fermer l’onglet. Un arrêt brutal peut entraîner la perte des dernières modifications. À la réouverture, vous retrouvez la question active, les réponses, les annotations, les durées et les modes d’affichage. Le microphone reste éteint et rien n’est partagé. Les piles d’annulation et de rétablissement sont réinitialisées. Les préférences vocales sont enregistrées séparément.

Les sessions restent liées au profil du navigateur et à l’origine du site (protocole, hôte et port). ParlNote ne transmet pas le contenu des sessions et ne chiffre pas la base locale. L’effacement des données, la navigation privée et les limites de stockage peuvent empêcher ou supprimer les sauvegardes. Conservez les travaux importants au format PDF. Un PDF ne peut pas être réimporté comme session modifiable.

Si le stockage est indisponible, continuez dans cet onglet. Rétablissez les autorisations ou libérez de l’espace, puis cliquez sur **Retry**. En cas de conflit avec un autre onglet, exportez vos modifications avant de confirmer **Reload latest**. Le rechargement abandonne les modifications non enregistrées de cet onglet. Les versions ne sont pas fusionnées automatiquement.

## Développement et tests

ParlNote utilise React, TypeScript et Vite. L’application fonctionne dans le navigateur, sans serveur applicatif.

| Commande | Fonction |
| --- | --- |
| `npm test` | Exécute les tests unitaires de comparaison de textes en français, d’historique des modifications, de stockage des sessions, de partage audio et de reconnaissance vocale. |
| `npm run test:browser` | Lance un serveur local sur le port 5185 et exécute les tests Playwright dans Chrome avec des données vocales simulées. Les exemples d’impression sont enregistrés dans `test-results/`. |
| `npm run build` | Vérifie les types TypeScript et génère la version de production. |

GitHub Actions exécute ces trois commandes sur `main` et sur chaque pull request.

Pour tester le microphone, prononcez deux phrases courtes. Modifiez la première pendant que vous en dictez une troisième. Vérifiez que la modification et la nouvelle phrase figurent toutes deux dans la transcription.

La [feuille de route](ROADMAP.md) décrit la conception de l’application et les vérifications prévues.
