// Is this search result about this business? Names in Arabic and English, names that say nothing, and chains.
const R = '../agent/';
const { isAbout, isNameless } = require(R + 'identity'),
  { isChain } = require(R + 'chains'),
  assert = require('assert');
const A = 'Al Malqa, Riyadh الملقا، الرياض 13521 Saudi Arabia';
let bad = 0;
const t = (got, want, l) => {
  if (got !== want) {
    bad++;
    console.log('WRONG', l, got);
  }
};
for (const [n, x, w] of [
  ['تاكو ميهيكو', 'Tacoville تاكو فيل (@tacoville.sa) الملقا الرياض', false],
  ['تاكو ميهيكو', 'مطعم تاكو ميهيكو بالرياض', true],
  ['عصير وبيتزا الملقا', 'Maenza Pizza الملقا الرياض بيتزا (@maenzapizza)', false],
  ['حمام عبده الملقا -طلبات خارجية', 'حمام عبده (@hamamabdohsa) مطعم مصري', true],
  ['TAO (Cloud Kitchen)', 'Best sushi in Riyadh call 011 400 0840', false],
  ['TAO (Cloud Kitchen)', 'TAO Riyadh menu', true],
  ['TAO (Cloud Kitchen)', 'Tao Group New York', false],
  ['مؤسسة إبداع العزل للمقاولات', 'شركة عزل اسطح بالرياض 0550000601', false],
  ['مؤسسة إبداع العزل للمقاولات', 'مؤسسة ابداع العزل - الرياض', true],
  ['شركة آل ظبية للمقاولات المحدودة', 'شركة ال ظبيه للمقاولات', true],
  ['شركة آل ظبية للمقاولات المحدودة', 'شركة النور للمقاولات', false],
  ['Moroccan Barber', 'Moroccan Barber Riyadh', true],
  ['Moroccan Barber', 'Turkish Barber Riyadh', false],
  ['Al Noor Contracting', 'Noor contracting est. Riyadh', true],
  ['WOODS Cafe وودز', 'وودز محمصة', true],
  ["Tony's Pizzeria", 'Tonys Pizza Austin', true],
  ['Dr. Nadia Alfahim', '@dr.nadia.alfahim Dr Nadia Alfahim clinic', true],
])
  t(isAbout(n, x, A), w, n + ' <> ' + x);
for (const [n, w] of [
  ['عيادات', true],
  ['Pizza Restaurant', true],
  ['مطعم الملقا', true],
  ['Strock', false],
  ['مؤسسة زدني للمقاولات العامة', false],
])
  t(isNameless(n, A), w, 'nameless ' + n);
for (const [n, w] of [
  ['دجاج كنتاكي', true],
  ['كنتاكي', true],
  ['البيك', true],
  ['مطعم البيك', true],
  ['البيكر للحلويات', false],
  ['ماكدونالدز الملقا', true],
  ['ستاربكس', true],
  ['Taco Mexico', false],
  ['حلاق النجوم', false],
  ['مطعم كودو', true],
  ['Al Noor Contracting', false],
  ['بارنز كوفي', true],
  ['صيدلية النهدي', true],
  ['مؤسسة النهدي للمقاولات', false],
  ['مؤسسة زدني', false],
])
  t(isChain(n), w, 'chain ' + n);
console.log(bad ? bad + ' wrong' : 'ok');
process.exit(bad ? 1 : 0);
