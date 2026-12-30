// Filtre d'insults per a noms d'usuari i de lliga (valencià i castellà).
// Es normalitza (sense accents, minúscules, 0→o, 1/l→i, 3→e, 4→a, 5→s) per a enxampar variants com "put4" o "m1erda".
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/0/g, 'o').replace(/[1l|!]/g, 'i').replace(/3/g, 'e').replace(/[4@]/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't');
// Paraules que no poden començar cap paraula del nom
const START = ['puta', 'puto', 'putes', 'putero', 'mierd', 'merd', 'cabron', 'cabrons', 'gilipoll', 'gilipuert', 'imbecil', 'idiota', 'subnormal',
  'maricon', 'marica', 'cony', 'coño', 'joder', 'jodete', 'follar', 'follad', 'zorra', 'capull', 'pendej', 'retrasad', 'mongolo',
  'nazi', 'hitler', 'negrata', 'sudaca', 'malparit', 'collons', 'cagon', 'mamon', 'mamona', 'chupamel', 'chupapoll', 'ostia', 'hostia', 'tonto', 'tonta',
  'bastard', 'hdp', 'pvta', 'fuck', 'shit', 'bitch', 'cunt', 'dick', 'nigger', 'nigga', 'faggot', 'violad', 'pederast', 'pedofil', 'terrorist', 'eta', 'isis'].map(norm);
// Paraules que no poden aparéixer en cap lloc, encara que estiguen juntes ("filldeputa")
const ANY = ['hijodeputa', 'hijoputa', 'filldeputa', 'fillputa', 'gilipollas', 'malparit', 'subnormal', 'mecagoen', 'mecagonen', 'cagoendeu', 'cagonDeu', 'putamadre', 'mierda', 'merda'].map((w) => norm(w).replace(/[^a-z]/g, ''));
// Paraules que només es bloquegen si són la paraula sencera
const EXACT = ['polla', 'pollas', 'pollon', 'cul', 'culo', 'cono', 'coño', 'cagar', 'mear', 'tetas', 'teta'].map(norm);
const SAFE = ['etapa', 'etapes', 'tontina', 'hostal', 'putxol', 'putxet', 'dickens', 'mongolia', 'retrasada?no'].map(norm);
export function badName(s) {
  const n = norm(s), words = n.split(/[^a-z]+/).filter(Boolean), joined = n.replace(/[^a-z]/g, '');
  if (ANY.some((w) => joined.includes(w))) return true;
  return words.some((w) => EXACT.includes(w)) || words.some((w) => !SAFE.some((x) => w.startsWith(x)) && START.some((b) => (b.length <= 3 ? w === b : w.startsWith(b))));
}
