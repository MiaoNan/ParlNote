# ParlNote

[English](README.md) · [简体中文](README.zh-CN.md) · **Français**

ParlNote est une application web dédiée à la pratique du français oral. Elle transcrit en temps réel les réponses des élèves. L’enseignant peut vérifier la transcription au fil de l’échange, puis corriger les erreurs de langue et proposer d’autres formulations. Il peut ensuite réunir les réponses et ses annotations dans une fiche de révision au format PDF.

![ParlNote affiche les corrections grammaticales dans la transcription et une proposition de reformulation sous la phrase d’origine](image.png)

## Trois façons d’annoter une réponse

ParlNote distingue les erreurs de transcription des erreurs de langue. Les trois types de modification se font à partir de la transcription elle-même.

| Modification | Quand l’utiliser | Exemple |
| --- | --- | --- |
| **Fix transcript** · Rectifier la transcription | La reconnaissance vocale a mal interprété un mot. Vous pouvez le rectifier sans attribuer l’erreur à l’élève. | L’élève a dit *Lyon*, mais la transcription indique *Lille*. Remplacez *Lille* par *Lyon*. |
| **Correct** · Corriger | L’élève a fait une erreur de grammaire ou de vocabulaire. Les mots supprimés apparaissent en rouge et sont barrés. Les ajouts apparaissent en vert. | *Je vais à le cinéma.* → *Je vais au cinéma.* |
| **Reformulation** · Reformuler | Vous souhaitez proposer une autre façon d’exprimer la même idée. Sélectionnez un passage et tapez votre texte à la place. La reformulation apparaît sous la phrase et les corrections précédentes sont conservées. | *J’ai beaucoup aimé le film.* → *Le film m’a beaucoup plu.* |

## Lancer l’application en local

Utilisez Node.js 22 ou 24, npm et la version de Chrome pour ordinateur. Exécutez les commandes suivantes à la racine du projet.

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Ouvrez dans Chrome l’adresse locale indiquée par Vite. Une fois les dépendances installées, seule la deuxième commande est nécessaire. Sur une page vierge, cliquez sur **Try example** pour explorer la transcription annotée ci-dessus sans utiliser de microphone.

## Utiliser ParlNote en cours

1. **Recueillir une réponse.** Choisissez **French (France)** ou **French (Canada)**, puis cliquez sur **Start recording**. Vous pouvez aussi saisir la réponse au clavier. Les nouvelles phrases s’ajoutent à la fin du texte. Vous pouvez modifier les passages précédents pendant l’enregistrement.
2. **Corriger le texte.** Cliquez sur **Stop** après l’enregistrement ou sur **Review text** après une saisie au clavier ou une interruption. Le mode **Correct** est activé par défaut. Modifiez directement le texte. Pour corriger des mots sélectionnés, effacez-les avant de taper. Les mots barrés en rouge sont protégés. Cliquez sur **Resume** pour reprendre l’enregistrement.
3. **Proposer une reformulation.** Sélectionnez les mots à changer et commencez à taper. Une petite fenêtre s’ouvre avec toute la phrase corrigée, où votre texte remplace la sélection. Appuyez sur Entrée ou cliquez sur **Done** pour enregistrer, ou sur Échap pour annuler. Cliquez sur la proposition en vert pour la modifier. Effacez tout son texte pour la supprimer.
4. **Relire et terminer.** Passez de **Original** à **Corrections** pour comparer la réponse initiale et la version annotée. Si vous modifiez un passage annoté avec **Fix transcript**, les annotations concernées disparaissent. **Undo** permet de les rétablir. Cliquez sur **Finish** pour passer en lecture seule, puis sur **Edit** pour reprendre la correction.
5. **Changer de question.** Utilisez **Previous page** et **Next page**. À la dernière question, **Next page** ouvre une nouvelle page vierge. Chaque question conserve sa transcription, ses annotations et son historique de modifications.
6. **Exporter la fiche de révision.** Cliquez sur **Export PDF**, puis choisissez « Enregistrer au format PDF » dans la boîte de dialogue d’impression de Chrome. La fiche réunit toutes les questions qui contiennent du texte, avec leurs corrections et leurs reformulations. Si un enregistrement est en cours, ParlNote l’arrête et attend les derniers mots avant d’ouvrir la boîte de dialogue. Pour une impression au format A4, désactivez les en-têtes et les pieds de page du navigateur.

## Reconnaissance vocale et confidentialité

ParlNote utilise l’API Web Speech du navigateur et ne conserve aucun enregistrement audio. La saisie au clavier reste disponible même si la reconnaissance vocale ne fonctionne pas sur votre appareil.

- **On-device only** est le mode par défaut. L’appareil doit prendre en charge la reconnaissance locale pour la variété de français choisie. Si l’application vous y invite, cliquez sur **Set up & start** pour télécharger le module linguistique. Certains appareils ne prennent en charge que les phrases courtes.
- **Browser service** est facultatif. Si vous activez cette option, le navigateur peut transmettre le son à son fournisseur de services de reconnaissance vocale.

**Exportez la fiche avant de recharger la page ou de fermer l’onglet.** Les questions et les modifications sont conservées uniquement dans la mémoire de l’onglet en cours.

## Développement et tests

ParlNote utilise React, TypeScript et Vite. L’application fonctionne dans le navigateur, sans serveur applicatif.

| Commande | Fonction |
| --- | --- |
| `npm test` | Exécute les tests unitaires de comparaison de textes en français, d’historique des modifications et de reconnaissance vocale. |
| `npm run test:browser` | Lance un serveur local sur le port 5185 et exécute les tests Playwright dans Chrome avec des données vocales simulées. Les exemples d’impression sont enregistrés dans `test-results/`. |
| `npm run build` | Vérifie les types TypeScript et génère la version de production. |

GitHub Actions exécute ces trois commandes sur `main` et sur chaque pull request.

Pour tester le microphone, prononcez deux phrases courtes. Modifiez la première pendant que vous en dictez une troisième. Vérifiez que la modification et la nouvelle phrase figurent toutes deux dans la transcription.

La [feuille de route](ROADMAP.md) décrit la conception de l’application et les vérifications prévues.
