umask 022
run() { echo "\$ $*"; "$@"; echo "[$?]"; }
dates() { "$@" 2>&1 | sed 's/20..-..-.. ..:../DATE/'; }
mkdir -p d/e; echo hola > a.txt; echo b > d/b.txt; : > d/e/vacio; ln -s ../a.txt d/l; echo '#!/bin/sh' > s.sh; chmod 750 s.sh
for i in 1 2 3 4 5 6 7 8; do echo "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; done > n.txt
echo "== tar"
run tar -cvf t.tar a.txt d/e s.sh n.txt
run tar tf t.tar
run tar xvf t.tar -C nodir
mkdir o; run tar xvf t.tar -C o; cat o/a.txt; stat -c '%a %s %n' o/a.txt o/s.sh o/d/e
run tar cf - a.txt | wc -c
run tar -xf t.tar -O a.txt
run tar tf t.tar nope
run tar cf u.tar nope a.txt; run tar tf u.tar
run tar cf x.tar; run tar; run tar -cx; run tar -Q; run tar --foo; run tar xf no.tar; run tar xzf no.tgz; run tar tf a.txt; run tar tzf a.txt
run tar czf z.tgz d/e a.txt; run tar tzf z.tgz; run tar tf z.tgz; run tar -rf z.tgz n.txt; run tar xkvf z.tgz -C o
run tar rvf t.tar d/l; run tar uvf t.tar a.txt; run tar tf t.tar
run tar cvf e.tar --exclude='*.txt' --exclude=e d a.txt s.sh
mkdir s; run tar xvf t.tar --strip-components=1 -C s; ls s
n=$(printf 'x%.0s' {1..150}); echo largo > $n; tar cf l.tar $n; run tar tf l.tar
echo "== gzip"
cp a.txt g.txt; run gzip g.txt; ls g*; run gzip g.txt.gz; run gunzip -k g.txt.gz; cat g.txt; run gzip -t g.txt.gz; run zcat g.txt.gz; run gunzip g.txt.gz < /dev/null
run gzip d; run gzip nope; run gunzip a.txt; run gunzip nope; run gzip -Z a.txt; echo x > q.gz; run gunzip q.gz; run gzip -l q.gz
run gzip -c a.txt | run zcat; echo hola | gzip | gunzip; run gzip -tv g.txt.gz; ln -s a.txt ln; run gzip ln
cat a.txt | gzip -c | wc -c; gzip -c a.txt | wc -c; gzip -nc a.txt | base64; zcat < g.txt.gz; run zcat a.txt
echo "== zip"
run zip z.zip a.txt nope; run zip z.zip a.txt s.sh; run zip -r z d/e; run zip -q z.zip d/b.txt; run zip -d z.zip nope; run zip -d z.zip s.sh; run zip -T z.zip
run zip -j j.zip d/b.txt; run zip -y y.zip d/l d; run zip k; run zip --foo k a.txt; run zip -Q k a.txt; run zip nodir/z.zip a.txt; run zip q.gz a.txt; cp a.txt bad.zip; run zip bad.zip a.txt
run zip -u z.zip a.txt; run zip -r w.zip d/e -x '*vac*'; run zip -m m.zip g.txt; ls g.txt; run zip -d m.zip g.txt; run zip -r no.zip nope; run zip -v v.zip a.txt
run unzip -Z1 z.zip; dates run unzip -l z.zip; dates run unzip -v z.zip; dates run unzip -lq z.zip; dates run unzip -l z.zip nono; run unzip -t z.zip; run unzip -tq z.zip
run unzip z.zip -d u1; cat u1/a.txt; stat -c '%a %n' u1/a.txt; run unzip z.zip -d u1; run unzip -n z.zip -d u1; run unzip -o z a.txt -d u1; run unzip z.zip nono -d u1; run unzip -p z.zip a.txt
run unzip y.zip -d u2; readlink u2/d/l; run unzip nope; run unzip a.txt; run unzip z.zip -d no/dir; run unzip -qo z.zip -x 'd/*' -d u3; ls u3; run unzip -oj z.zip 'd/*' -d u4; dates run unzip -l y.zip d/l
