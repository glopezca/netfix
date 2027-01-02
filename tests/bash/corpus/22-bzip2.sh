umask 022
run() { echo "\$ $*"; "$@"; echo "[$?]"; }
echo hola > a.txt; echo b > b.txt; mkdir d; : > v; for i in 1 2 3 4 5 6 7 8; do echo "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; done > n.txt
for i in {1..600}; do echo "línea $((i * 7919 % 1000)) de la mina $((i * i)): oro y mithril"; done > m.txt
echo "== bytes"
bzip2 -c a.txt | base64; bzip2 -c m.txt | base64 | tail -n 3; bzip2 -1 < m.txt | wc -c; bzip2 < v | base64; cat n.txt m.txt | bzip2 -5 | base64 | tail -n 2
for l in 1 3 4 6 9; do gzip -n -$l -c m.txt | base64 | tail -n 2; done
echo "== bzip2"
run bzip2 -k a.txt; run bzip2 -k a.txt; run bzip2 -kf a.txt; run bzip2 -kv n.txt; run bzip2 -kv v; run bzip2 a.txt.bz2; run bzip2 -q a.txt.bz2; run bzip2 d; run bzip2 nope; run bzip2 -c a.txt b.txt > ab; run bzip2 -Z a.txt; run bzip2 --foo; run bzip2 -h; run bzip2 -- nope
run bzip2 -t a.txt; run bzip2 -t a.txt.bz2; run bzip2 -tv a.txt.bz2 n.txt.bz2; run bzip2 -t d nope; run bzip2 -d a.txt.bz2; run bzip2 -dfkv n.txt.bz2; run bzip2 -dkfv a.txt.bz2 a.txt; run bzip2 -dcv a.txt.bz2; bzip2 -c a.txt b.txt | bzcat
run bunzip2 nope; run bunzip2 b.txt; cp a.txt x.bz2; run bunzip2 x.bz2; run bzcat x.bz2; run bzcat -f x.bz2; cp n.txt.bz2 raro; run bunzip2 raro; run head -n 1 raro.out; cp n.txt.bz2 t.tbz2; run bunzip2 t.tbz2; ls *.bz2 raro* t.*
echo hola | bzip2 | bunzip2; echo hola | run bunzip2; echo hola | run bzip2 -t; echo hola | bzip2 | run bzip2 -tv; printf '' | run bunzip2; printf 'hi' | run bunzip2; run bzip2 --decompress --keep --stdout n.txt.bz2 | wc -l
ln -s n.txt ln; run bzip2 ln; run bzip2 -fk ln; chmod 600 v; rm v.bz2; run bzip2 v; stat -c '%a %s' v.bz2
echo "== daños"
head -c 40 n.txt.bz2 > corto.bz2; run bunzip2 corto.bz2 a.txt.bz2; run bzip2 -t corto.bz2; run bzip2 -tv corto.bz2 a.txt; cat corto.bz2 | run bunzip2
{ head -c 12 n.txt.bz2; printf X; tail -c +14 n.txt.bz2; } > mal.bz2; run bunzip2 mal.bz2; run bzip2 -t mal.bz2; run bzcat mal.bz2
cat n.txt.bz2 a.txt > cola.bz2; run bunzip2 -k cola.bz2; run bzip2 -t cola.bz2; run bzip2 -tv cola.bz2
echo "== tar"
run tar cjf t.tar.bz2 a.txt d; file t.tar.bz2; run tar tf t.tar.bz2; run tar tjf t.tar.bz2; run tar xjvf t.tar.bz2; run tar caf u.tbz2 a.txt; file u.tbz2; run tar czf z.tgz a.txt; run tar tjf z.tgz; run tar tzf u.tbz2; run tar tjf a.txt; run tar tf corto.bz2; run tar tf mal.bz2; run tar rf u.tbz2 a.txt; run tar xjf no.tbz; run tar --bzip2 -tf u.tbz2; cat u.tbz2 | run tar tj; tar cjf - a.txt | bunzip2 | wc -c
