// Writes the text of the About screen: the privacy policy and the licences of what the app is built from.
// Run after changing docs/PRIVACY.md or a dependency: node scripts/make-about.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n');

const [head, ...rest] = read('docs', 'PRIVACY.md').replace(/<!--[\s\S]*?-->/g, '').split(/^## /m);
const intro = head.replace(/^# .*/, '').trim();
const privacy = rest.map((section) => {
  const [title, ...body] = section.split('\n');
  return { title: title.trim(), body: body.join('\n').trim() };
});

// Most MIT and ISC texts differ only in who holds the copyright: show each notice, and the shared terms once.
const TERMS = /Permission (is hereby granted, free of charge|to use, copy, modify)/;
const TITLE = /^\(?(the )?(mit|isc) license( \((mit|isc)\))?\)?:?$/i;
const groups = new Map();
const add = (name, text) => {
  const start = Math.max(0, text.search(TERMS));
  const terms = text.slice(start);
  const key = terms.replace(/\s+/g, ' ');
  if (!groups.has(key)) groups.set(key, { names: [], notices: new Set(), terms });
  const group = groups.get(key);
  group.names.push(name);
  for (const line of text.slice(0, start).split('\n').map((l) => l.trim())) if (line && !TITLE.test(line)) group.notices.add(line);
};

// Tools that build, bundle or type-check the app. They, and what only they need, are not part of it.
const BUILD_ONLY =
  /^(@types\/.*|@babel\/(?!runtime$).*|babel-.*|typescript|@expo\/(cli|config.*|env|fingerprint|image-utils|local-build-cache-provider|metro|metro-config|plist|require-utils|schema-utils)|expo-modules-(autolinking|cli|macros)|@react-native\/(codegen|community-cli-plugin|gradle-plugin|jest-preset|metro-config)|react-devtools-core|hermes-compiler|flow-parser|metro-source-map|loose-envify|xml2js|yargs|tinyglobby|semver)$/;
// Packages published from these repositories without a licence file: another package from the same one has it.
const SAME_REPOSITORY = [
  [/github\.com\/expo\/expo(\.git)?$/, 'expo'],
  [/github\.com\/(facebook|react)\/react-native(\.git)?$/, 'react-native'],
];
const modules = path.join(root, 'node_modules');
/** The folder Node would load `name` from for a package in `from`; null for an optional one not installed. */
const find = (name, from) => {
  for (let dir = from; dir.startsWith(modules); dir = path.dirname(dir)) {
    const found = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(found, 'package.json'))) return found;
  }
  const top = path.join(modules, name);
  return fs.existsSync(path.join(top, 'package.json')) ? top : null;
};
const manifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const licenceFiles = (dir) => fs.readdirSync(dir).filter((f) => /^(licen[cs]e|notice|copying)/i.test(f)).map((f) => path.join(dir, f));
const text = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();

const app = JSON.parse(read('package.json'));
const packages = new Set(Object.keys(app.dependencies).map((name) => find(name, root)));
for (const dir of packages) {
  const { dependencies, peerDependencies } = manifest(dir);
  for (const name of Object.keys({ ...dependencies, ...peerDependencies })) {
    // Peers include test tools this project installs for itself.
    const found = BUILD_ONLY.test(name) || name in app.devDependencies ? null : find(name, dir);
    if (found) packages.add(found);
  }
}
const versions = new Map();
for (const dir of packages) {
  const { name, version } = manifest(dir);
  versions.set(name, new Set(versions.get(name)).add(version));
}
const seen = new Set();
for (const dir of packages) {
  const { name, version, license, repository } = manifest(dir);
  const label = versions.get(name).size > 1 ? `${name} ${version}` : name;
  if (seen.has(label)) continue;
  seen.add(label);
  const url = repository?.url ?? repository ?? '';
  let files = licenceFiles(dir);
  const sibling = SAME_REPOSITORY.find(([pattern]) => pattern.test(url));
  if (!files.length && sibling) files = licenceFiles(path.join(modules, sibling[1]));
  const vendor = path.join(dir, 'vendor');
  if (fs.existsSync(vendor)) {
    for (const d of fs.readdirSync(vendor, { withFileTypes: true })) {
      if (d.isDirectory()) for (const f of licenceFiles(path.join(vendor, d.name))) add(`${d.name} (in ${label})`, text(f));
    }
  }
  for (const f of files) add(files.length > 1 && f !== files[0] ? `${label} (${/font/i.test(f) ? 'font' : path.basename(f)})` : label, text(f));
  if (!files.length) {
    if (!license) throw new Error(`${label} names no licence: add its text by hand`);
    add(label, `Licence: ${license}. This package was published without a licence text.${url ? `\nSource: ${url.replace(/^git\+/, '')}` : ''}`);
  }
}

// Android libraries named in the Gradle files of the packages above, with the licence each declares in its
// Maven pom. Check them again when an Expo or React Native upgrade changes those files.
const APACHE = [
  'AndroidX', 'AndroidX CameraX', 'Material Components for Android', 'Kotlin', 'kotlinx.coroutines', 'OkHttp', 'Okio', 'zstd-kmp',
  'Glide', 'Glide Transformations', 'APNG4Android', 'AndroidSVG', 'Android Image Cropper', 'fbjni', 'SoLoader',
  'Apache Commons Codec', 'Apache Commons IO', 'Dagger', 'Jakarta Dependency Injection',
];
const apache = text(path.join(modules, 'typescript', 'LICENSE.txt'));
if (!/^Apache License\s+Version 2\.0/.test(apache)) throw new Error('typescript no longer carries the Apache 2.0 text: find it elsewhere');
for (const name of APACHE) add(`${name} (Android)`, apache);
// Notices those libraries ship inside their files, which Apache 2.0 asks to pass on.
const NOTICES = {
  OkHttp: `Note that publicsuffixes.gz is compiled from The Public Suffix List:
https://publicsuffix.org/list/public_suffix_list.dat

It is subject to the terms of the Mozilla Public License, v. 2.0:
https://mozilla.org/MPL/2.0/`,
  'Apache Commons Codec': `Apache Commons Codec
Copyright 2002-2014 The Apache Software Foundation

This product includes software developed at
The Apache Software Foundation (http://www.apache.org/).

src/test/org/apache/commons/codec/language/DoubleMetaphoneTest.java
contains test data from http://aspell.net/test/orig/batch0.tab.
Copyright (C) 2002 Kevin Atkinson (kevina@gnu.org)

===============================================================================

The content of package org.apache.commons.codec.language.bm has been translated
from the original php source code available at http://stevemorse.org/phoneticinfo.htm
with permission from the original authors.
Original source copyright:
Copyright (c) 2008 Alexander Beider & Stephen P. Morse.`,
  'Apache Commons IO': `Apache Commons IO
Copyright 2001-2008 The Apache Software Foundation

This product includes software developed by
The Apache Software Foundation (http://www.apache.org/).`,
  'Jakarta Dependency Injection': `# Notices for Eclipse Jakarta Dependency Injection

This content is produced and maintained by the Eclipse Jakarta Dependency Injection project.

* Project home: https://projects.eclipse.org/projects/cdi.batch

## Trademarks

Jakarta Dependency Injection is a trademark of the Eclipse Foundation.

## Copyright

All content is the property of the respective authors or their employers. For
more information regarding authorship of content, please consult the listed
source code repository logs.

## Declared Project Licenses

This program and the accompanying materials are made available under the terms
of the Apache License, Version 2.0 which is available at
https://www.apache.org/licenses/LICENSE-2.0.

SPDX-License-Identifier: Apache-2.0

## Source Code

The project maintains the following source code repositories:

https://github.com/eclipse-ee4j/injection-api
https://github.com/eclipse-ee4j/injection-spec
https://github.com/eclipse-ee4j/injection-tck

## Third-party Content

This project leverages the following third party content.

None

## Cryptography

None`,
};
for (const [name, notice] of Object.entries(NOTICES)) add(`${name} (Android, notice)`, notice);
add('Hermes (Android)', text(path.join(modules, 'hermes-parser', 'LICENSE')));
for (const [name, licence, url] of [
  ['Glide', 'Simplified BSD License and Apache License 2.0', 'https://github.com/bumptech/glide'],
  ['Fresco', 'MIT', 'https://github.com/facebook/fresco/blob/main/LICENSE'],
  ['Yoga', 'MIT', 'https://github.com/facebook/yoga/blob/master/LICENSE'],
  ['libavif', 'BSD 2-Clause License', 'https://github.com/AOMediaCodec/libavif/blob/master/LICENSE'],
  ['Brotli', 'MIT', 'https://github.com/google/brotli'],
  ['Kolibri, Pika and Expo Modules v2', 'MIT', 'https://github.com/expo'],
]) {
  add(`${name} (Android, declared licence)`, `Licence: ${licence}. This library was published without a licence text.\nSource: ${url}`);
}

const licences = [...groups.values()].map(({ names, notices, terms }) => ({ names, text: [[...notices].join('\n'), terms].filter(Boolean).join('\n\n') }));

const out = path.join(root, 'src', 'features', 'about', 'content.ts');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(
  out,
  `// Made by scripts/make-about.js: do not edit.
export const PRIVACY_INTRO = ${JSON.stringify(intro)};
export const PRIVACY: { title: string; body: string }[] = ${JSON.stringify(privacy, null, 2)};
export const LICENCES: { names: string[]; text: string }[] = ${JSON.stringify(licences, null, 2)};
`,
);
console.log(`${privacy.length} privacy sections, ${licences.length} licence texts`);
