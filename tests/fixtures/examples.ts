export const examples: [string, string, string[]][] = [
  ['Je vais à le cinéma.', 'Je vais au cinéma.', ['-à le', '+au']],
  ["J'ai acheté beaucoup fruits.", "J'ai acheté beaucoup de fruits.", ['+de']],
  ['Je regarde à la télévision.', 'Je regarde la télévision.', ['-à']],
  ["Hier, j'ai allé au marché.", 'Hier, je suis allé au marché.', ["-j'ai", '+je suis']],
  ["Hier, j'ai allé à le marché et j'ai acheté beaucoup fruits.",
    "Hier, je suis allé au marché et j'ai acheté beaucoup de fruits.", ["-j'ai", '+je suis', '-à le', '+au', '+de']],
  ['Je vais aller y demain.', 'Je vais y aller demain.', ['-aller', '+aller']],
  ["Je suis alle a l'ecole.", "Je suis allé à l'école.", ["-alle a l'ecole", "+allé à l'école"]],
  ['Est-ce que tu viens ?', 'Est-ce que tu viens !', ['-?', '+!']],
  ['Ça va très bien.', 'Ça va tre\u0300s bien.', []],
  ['Il s’est trompé.', 'Il s’est trompé.', []],
]
