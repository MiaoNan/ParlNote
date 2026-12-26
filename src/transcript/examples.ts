type Example = {
  prompt: string
  answer: string
  marks: [string, string, ('Correct' | 'Reformulate')?][]
}

export const examples: Example[] = [
  {
    prompt: `Racontez un week-end passé avec des amis.

1. Où êtes-vous allé(e) ?
2. Qu’avez-vous fait ensemble ?
3. Quel moment avez-vous préféré et pourquoi ?`,
    answer: "Le week-end dernier, je suis allé à Lyon avec des amis. Samedi matin, j'ai allé au marché du quartier. J'ai acheté beaucoup fruits et du fromage.\nEnsuite, on a pique-niqué au bord du Rhône. Le soir, on est allés à le cinéma. J'ai beaucoup aimé le film. Mais mon meilleur souvenir, c’est le pique-nique : on a passé deux heures à rire et à raconter nos souvenirs d’école.",
    marks: [
      ["Samedi matin, j'ai allé au marché du quartier.", 'Samedi matin, je suis allé au marché du quartier.'],
      ["J'ai acheté beaucoup fruits et du fromage.", "J'ai acheté beaucoup de fruits et du fromage."],
      ['Le soir, on est allés à le cinéma.', 'Le soir, on est allés au cinéma.'],
      ['Samedi matin, je suis allé au marché du quartier.', 'Samedi matin, j’ai fait un tour au marché du quartier.', 'Reformulate'],
      ["J'ai beaucoup aimé le film.", "Le film m'a beaucoup plu.", 'Reformulate'],
    ],
  },
  {
    prompt: `Présentez un lieu de votre quartier que vous aimez particulièrement.

1. Où se trouve ce lieu ?
2. À quoi ressemble-t-il ?
3. Qu’avez-vous l’habitude d’y faire ?`,
    answer: 'Près de chez moi, il y a une petit librairie. Elle se trouve en face de le parc. Dans la vitrine, il y a toujours des livres que je ne connais pas.\nLe samedi, je vais là-bas pour lire des bande dessinées. Le libraire me conseille souvent un nouveau titre. Je ne vois pas le temps passer.',
    marks: [
      ['une petit librairie', 'une petite librairie'],
      ['en face de le parc', 'en face du parc'],
      ['des bande dessinées', 'des bandes dessinées'],
      ['Le samedi, je vais là-bas pour lire des bandes dessinées.', 'Le samedi, j’y vais pour lire des BD.', 'Reformulate'],
      ['Je ne vois pas le temps passer.', 'Je pourrais y passer des heures.', 'Reformulate'],
    ],
  },
  {
    prompt: `Vous souhaitez apprendre à faire du pain. Appelez une école de cuisine pour vous renseigner.

1. Demandez quels sont les horaires des cours.
2. Renseignez-vous sur le tarif et ce qu’il comprend.
3. Demandez ce que vous devez apporter au premier cours.`,
    answer: 'Bonjour, je vous appelle parce que je voudrais apprendre de faire du pain. Est-ce que vous proposez des cours le samedi ? La semaine, je finis le travail assez tard.\nCombien coûte les trois séances ? Est-ce que la farine est compris dans le prix ? Je dois apporter quoi pour le premier cours ?',
    marks: [
      ['apprendre de faire', 'apprendre à faire'],
      ['Combien coûte les trois séances', 'Combien coûtent les trois séances'],
      ['la farine est compris', 'la farine est comprise'],
      ['Combien coûtent les trois séances ?', 'Quel est le tarif pour les trois séances ?', 'Reformulate'],
      ['Je dois apporter quoi pour le premier cours ?', 'Pourriez-vous me dire ce que je dois apporter pour le premier cours ?', 'Reformulate'],
    ],
  },
  {
    prompt: `Donnez votre avis sur le télétravail en vous appuyant sur votre expérience.

1. Quels avantages trouvez-vous à travailler chez vous ?
2. Qu’est-ce qui vous manque lorsque vous travaillez à distance ?
3. Comment répartiriez-vous votre temps entre la maison et le bureau ?`,
    answer: 'Je travaille chez moi depuis deux an. Le matin, je gagne presque une heure parce que je ne prends plus le métro. Je peux me concentrer plus facilement.\nPar contre, les échanges avec mes collègues me manque. En ligne, on parle rarement de autre chose que du travail. Pour moi, le mieux serait de passer deux jours par semaine au bureau.',
    marks: [
      ['depuis deux an', 'depuis deux ans'],
      ['mes collègues me manque', 'mes collègues me manquent'],
      ['de autre chose', 'd’autre chose'],
      ['Par contre, les échanges avec mes collègues me manquent.', 'Ce qui me manque, en revanche, c’est de pouvoir discuter avec mes collègues.', 'Reformulate'],
      ['Pour moi, le mieux serait de', 'À mon avis, le meilleur compromis serait de', 'Reformulate'],
    ],
  },
  {
    prompt: `Racontez un imprévu survenu au cours d’un voyage.

1. Que s’est-il passé ?
2. Comment avez-vous réagi à cette situation ?
3. Quelle leçon avez-vous tirée de cette expérience ?`,
    answer: 'En avril, ma sœur et moi avons pris le train pour Marseille. Quand nous sommes arrivées à Lyon, notre correspondance était déjà parti. On ne savait pas quoi faire.\nUne agente nous a proposé de prendre le train suivant sans payé de supplément. On a profité de ce temps pour visiter le quartier. Depuis, je prévois toujours assez de temps entre deux train.',
    marks: [
      ['notre correspondance était déjà parti', 'notre correspondance était déjà partie'],
      ['sans payé de supplément', 'sans payer de supplément'],
      ['entre deux train', 'entre deux trains'],
      ['Une agente nous a proposé de prendre le train suivant sans payer de supplément.', 'Une agente nous a proposé de prendre le train suivant sans frais supplémentaires.', 'Reformulate'],
      ['On ne savait pas quoi faire.', 'Sur le moment, nous étions complètement perdues.', 'Reformulate'],
    ],
  },
]

let index = 0
export function nextExample() {
  const example = examples[index]
  index = (index + 1) % examples.length
  return example
}
