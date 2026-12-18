import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSET_ROOT = path.join(ROOT, 'public', 'assets');
const MANIFEST_PATH = path.join(ROOT, 'ASSET_MANIFEST.json');
const BASELINE_PATH = path.join(ROOT, 'docs', 'asset-baseline.json');
const EXPECTED_ASSET_COUNT = 234;
const EXPECTED_MANIFEST_COUNT = 189;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

async function scanAssets() {
  const files = [];
  const issues = [];

  async function visit(directory, prefix = '') {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      issues.push('Cannot read ' + (prefix || 'public/assets') + ': ' + error.message);
      return;
    }

    entries.sort((a, b) => compareText(a.name, b.name));
    for (const entry of entries) {
      const relativePath = prefix ? prefix + '/' + entry.name : entry.name;
      const absolutePath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        issues.push('Symbolic links are not allowed in public/assets: ' + relativePath);
      } else if (entry.isDirectory()) {
        await visit(absolutePath, relativePath);
      } else if (entry.isFile()) {
        try {
          const content = await readFile(absolutePath);
          files.push({
            path: relativePath,
            bytes: content.length,
            sha256: createHash('sha256').update(content).digest('hex'),
          });
        } catch (error) {
          issues.push('Cannot hash ' + relativePath + ': ' + error.message);
        }
      } else {
        issues.push('Unsupported filesystem entry in public/assets: ' + relativePath);
      }
    }
  }

  await visit(ASSET_ROOT);
  files.sort((a, b) => compareText(a.path, b.path));
  return { files, issues };
}

function readPngDimensions(content, label, issues) {
  if (content.length < 24 || !content.subarray(0, 8).equals(PNG_SIGNATURE) || content.toString('ascii', 12, 16) !== 'IHDR') {
    issues.push(label + ': invalid or truncated PNG header');
    return null;
  }

  const width = content.readUInt32BE(16);
  const height = content.readUInt32BE(20);
  if (width === 0 || height === 0) {
    issues.push(label + ': PNG dimensions must be non-zero');
    return null;
  }
  return { width, height };
}

async function loadManifest(issues) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  } catch (error) {
    issues.push('Cannot parse ASSET_MANIFEST.json: ' + error.message);
    return { records: [], assetFiles: new Set() };
  }

  if (!Array.isArray(manifest.assets)) {
    issues.push('ASSET_MANIFEST.json: assets must be an array');
    return { records: [], assetFiles: new Set() };
  }
  if (manifest.totalProcessedAssets !== EXPECTED_MANIFEST_COUNT || manifest.assets.length !== EXPECTED_MANIFEST_COUNT) {
    issues.push('ASSET_MANIFEST.json: expected ' + EXPECTED_MANIFEST_COUNT + ' assets, found totalProcessedAssets=' + manifest.totalProcessedAssets + ', entries=' + manifest.assets.length);
  }

  const ids = new Set();
  const paths = new Set();
  const assetFiles = new Set();
  const records = [];

  for (const entry of manifest.assets) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id || typeof entry.path !== 'string') {
      issues.push('ASSET_MANIFEST.json: each entry needs a non-empty id and path');
      continue;
    }
    if (ids.has(entry.id)) issues.push('ASSET_MANIFEST.json: duplicate id ' + entry.id);
    if (paths.has(entry.path)) issues.push('ASSET_MANIFEST.json: duplicate path ' + entry.path);
    ids.add(entry.id);
    paths.add(entry.path);

    const parts = entry.path.startsWith('/assets/') ? entry.path.slice('/assets/'.length).split('/') : [];
    if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || part.includes(String.fromCharCode(92))) || !entry.path.toLowerCase().endsWith('.png')) {
      issues.push('ASSET_MANIFEST.json: invalid asset PNG path ' + entry.path);
      continue;
    }
    if (!Number.isInteger(entry.width) || entry.width <= 0 || !Number.isInteger(entry.height) || entry.height <= 0) {
      issues.push('ASSET_MANIFEST.json: invalid dimensions for ' + entry.id);
      continue;
    }

    const relativePath = parts.join('/');
    const absolutePath = path.join(ASSET_ROOT, ...parts);
    const assetRootPrefix = ASSET_ROOT + path.sep;
    if (!absolutePath.startsWith(assetRootPrefix)) {
      issues.push('ASSET_MANIFEST.json: path escapes public/assets: ' + entry.path);
      continue;
    }
    assetFiles.add(relativePath);

    try {
      const content = await readFile(absolutePath);
      const dimensions = readPngDimensions(content, entry.path, issues);
      if (dimensions && (dimensions.width !== entry.width || dimensions.height !== entry.height)) {
        issues.push(entry.path + ': manifest says ' + entry.width + 'x' + entry.height + ', PNG header says ' + dimensions.width + 'x' + dimensions.height);
      }
    } catch (error) {
      issues.push(entry.path + ': file is missing or unreadable (' + error.message + ')');
    }

    records.push({ id: entry.id, path: entry.path, width: entry.width, height: entry.height });
  }

  records.sort((a, b) => compareText(a.path, b.path));
  return { records, assetFiles };
}

function printIssues(issues) {
  for (const issue of issues) console.error('FAIL ' + issue);
}

async function recordBaseline() {
  const issues = [];
  const { files, issues: scanIssues } = await scanAssets();
  issues.push(...scanIssues);
  if (files.length !== EXPECTED_ASSET_COUNT) issues.push('Expected ' + EXPECTED_ASSET_COUNT + ' files under public/assets, found ' + files.length);
  const manifest = await loadManifest(issues);
  const filePaths = new Set(files.map((file) => file.path));
  for (const relativePath of manifest.assetFiles) {
    if (!filePaths.has(relativePath)) issues.push('Manifest path is not part of the public/assets inventory: ' + relativePath);
  }

  if (issues.length) {
    printIssues(issues);
    process.exitCode = 1;
    return;
  }

  const baseline = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    assetDirectory: 'public/assets',
    assetCount: files.length,
    manifestAssetCount: manifest.records.length,
    files,
    manifestAssets: manifest.records,
  };
  await writeFile(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
  console.log('Recorded baseline: ' + files.length + ' files under public/assets; ' + manifest.records.length + ' manifest PNG entries.');
}

async function verifyBaseline() {
  const issues = [];
  let baseline;
  try {
    baseline = JSON.parse(await readFile(BASELINE_PATH, 'utf8'));
  } catch (error) {
    console.error('FAIL Cannot read docs/asset-baseline.json: ' + error.message);
    process.exitCode = 1;
    return;
  }

  if (baseline.schemaVersion !== 1 || !Array.isArray(baseline.files) || !Array.isArray(baseline.manifestAssets)) {
    console.error('FAIL docs/asset-baseline.json has an unsupported or invalid schema');
    process.exitCode = 1;
    return;
  }

  const { files, issues: scanIssues } = await scanAssets();
  issues.push(...scanIssues);
  if (baseline.assetCount !== EXPECTED_ASSET_COUNT) issues.push('Baseline must record exactly ' + EXPECTED_ASSET_COUNT + ' assets, found ' + baseline.assetCount);
  if (files.length !== EXPECTED_ASSET_COUNT) issues.push('Expected ' + EXPECTED_ASSET_COUNT + ' files under public/assets, found ' + files.length);
  const currentByPath = new Map(files.map((file) => [file.path, file]));
  const baselineByPath = new Map(baseline.files.map((file) => [file.path, file]));

  for (const expected of baseline.files) {
    const actual = currentByPath.get(expected.path);
    if (!actual) {
      issues.push('Missing asset: ' + expected.path);
    } else {
      if (actual.bytes !== expected.bytes) issues.push(expected.path + ': byte length changed (' + expected.bytes + ' -> ' + actual.bytes + ')');
      if (actual.sha256 !== expected.sha256) issues.push(expected.path + ': SHA256 mismatch (expected ' + expected.sha256 + ', got ' + actual.sha256 + ')');
    }
  }
  for (const actual of files) {
    if (!baselineByPath.has(actual.path)) issues.push('Unexpected asset: ' + actual.path);
  }
  if (baseline.assetCount !== baseline.files.length) issues.push('Baseline assetCount does not match its files list');

  const manifest = await loadManifest(issues);
  const expectedManifest = [...baseline.manifestAssets].sort((a, b) => compareText(a.path, b.path));
  if (baseline.manifestAssetCount !== expectedManifest.length) issues.push('Baseline manifestAssetCount does not match its manifestAssets list');
  if (JSON.stringify(manifest.records) !== JSON.stringify(expectedManifest)) {
    issues.push('ASSET_MANIFEST.json entries (id/path/dimensions) differ from the recorded baseline');
  }

  for (const relativePath of manifest.assetFiles) {
    if (!currentByPath.has(relativePath)) issues.push('Manifest path is not part of the public/assets inventory: ' + relativePath);
  }

  if (issues.length) {
    printIssues(issues);
    console.error('Asset verification FAILED: ' + issues.length + ' issue(s), ' + files.length + ' current files, ' + manifest.records.length + ' manifest entries.');
    process.exitCode = 1;
    return;
  }

  console.log('PASS asset inventory: ' + files.length + '/' + baseline.assetCount + ' files');
  console.log('PASS SHA256 and byte length: ' + files.length + '/' + baseline.files.length + ' files');
  console.log('PASS manifest paths and PNG IHDR dimensions: ' + manifest.records.length + '/' + EXPECTED_MANIFEST_COUNT + ' entries');
  console.log('Asset verification PASSED.');
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--record') {
  await recordBaseline();
} else if (args.length === 0) {
  await verifyBaseline();
} else {
  console.error('Usage: node scripts/verify_assets.mjs [--record]');
  process.exitCode = 2;
}
