const fs = require('fs');
const ts = require('typescript');
const files = [
  'src/theme/colors.ts',
  'src/components/ChatWallpaper.tsx',
  'src/lib/offline/media-storage.ts',
];
let failed = false;
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  const result = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName: file,
    reportDiagnostics: true,
  });
  const errors = (result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
  if (errors.length) {
    failed = true;
    console.error(`FAIL ${file}`);
    for (const error of errors) console.error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  } else {
    console.log(`PASS ${file}`);
  }
}
for (const file of ['tsconfig.json']) {
  JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`PASS ${file} JSON`);
}
if (failed) process.exit(1);
