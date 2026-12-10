-- Novas idades da graduação infantil (idade que a criança completa no ano da graduação):
-- Branco qualquer idade (0), Amarelo 8, Laranja 10, Verde 14. Editável em Mais › Graus.
-- min_age 0 = qualquer idade: não exige data de nascimento.

update public.ranks set min_age = v.age
from (values (1, 0), (2, 8), (3, 10), (4, 14)) as v (grade, age)
where ranks.track = 'infantil' and ranks.grade = v.grade;
