#!/bin/sh
# Runs the tests of one commit: sh /test.sh <commit>. The two hosts are answered by the Worker (Reach in objects.js), and there is no other network.
set -e
git clone -q http://selvedge.internal/git /change
cd /change
git checkout -q --detach "$1"
if cmp -s package.json /packages/package.json && cmp -s package-lock.json /packages/package-lock.json; then
  mv /packages/node_modules node_modules
else
  echo "The change has other packages than the live version, so they are installed"
  npm ci --no-audit --no-fund --registry=http://npm.internal/
fi
exec npm run build:live
