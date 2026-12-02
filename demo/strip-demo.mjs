// DEV BRANCH ONLY. Removes the dev-only demo from the working tree, for a
// release to main (demo/release-to-main.sh runs it from a temporary copy,
// since it deletes this folder). Idempotent: safe to run twice.
//   - deletes src/demo/ and demo/ (with git rm, so merge conflicts in them
//     are resolved as "deleted")
//   - removes every block between a "DEMO-START" and a "DEMO-END" marker
//     line in shared text files (the lines themselves included)
//   - uninstalls the "three" package (package.json and package-lock.json)
//   - then checks that nothing of the demo is left, and fails if it is
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
const tracked = () => execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(Boolean);

run('git rm -r -q --ignore-unmatch -f src/demo demo');
if (existsSync('src/demo')) run('rm -rf src/demo');
if (existsSync('demo')) run('rm -rf demo');

const isStart = (l) => /^\s*(\/\/|<!--|#)\s*DEMO-START\b/.test(l);
const isEnd = (l) => /^\s*(\/\/|<!--|#)\s*DEMO-END\b/.test(l);
const textFile = (f) => /\.(js|mjs|css|html|md|json|yml|yaml|py)$/.test(f) && existsSync(f);
for (const f of tracked().filter(textFile)) {
  const lines = readFileSync(f, 'utf8').split('\n');
  if (!lines.some(isStart)) continue;
  const out = [];
  let skipping = false;
  for (const l of lines) {
    if (!skipping && isStart(l)) skipping = true;
    else if (skipping && isEnd(l)) skipping = false;
    else if (!skipping) out.push(l);
  }
  if (skipping) throw new Error(`${f}: a DEMO-START without a DEMO-END`);
  writeFileSync(f, out.join('\n'));
  run(`git add ${f}`);
  console.log(`stripped demo block(s) from ${f}`);
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (pkg.dependencies?.three || pkg.devDependencies?.three) {
  run('npm uninstall three --no-audit --no-fund');
  run('git add package.json package-lock.json');
}

// Nothing of the demo may remain.
const problems = [];
for (const f of tracked().filter(textFile)) {
  const text = readFileSync(f, 'utf8');
  text.split('\n').forEach((l, i) => {
    if (isStart(l) || isEnd(l)) problems.push(`${f}:${i + 1}: leftover marker`);
    if (/src\/demo\/|from ['"]three['"]|['"]three\/examples|DEMO_NUKE/.test(l)) problems.push(`${f}:${i + 1}: ${l.trim().slice(0, 80)}`);
  });
}
if (JSON.parse(readFileSync('package.json', 'utf8')).dependencies?.three) problems.push('package.json still lists three');
if (problems.length) {
  console.error('Demo leftovers:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('demo removed; no leftovers');
