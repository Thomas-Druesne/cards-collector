// npm run exe : crée les exécutables avec l'icône de l'app et l'icône du dossier.
// - node_modules/electron/dist/Card Collector.exe : copie d'Electron renommée, avec l'icône
// - Card Collector.exe (racine) : petit lanceur sans console qui démarre le précédent
// - desktop.ini : le dossier du projet affiche le logo dans l'Explorateur
// À relancer après une mise à jour d'Electron.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { rcedit } = require('rcedit');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'node_modules', 'electron', 'dist');
const appExe = path.join(dist, 'Card Collector.exe');
const ico = path.join(root, 'public', 'assets', 'app.ico');
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

(async () => {
  fs.copyFileSync(path.join(dist, 'electron.exe'), appExe);
  await rcedit(appExe, {
    icon: ico,
    'version-string': { ProductName: 'Card Collector', FileDescription: 'Card Collector', CompanyName: '', OriginalFilename: 'Card Collector.exe', InternalName: 'Card Collector' },
  });

  const launcher = path.join(root, 'Card Collector.exe');
  execFileSync(csc, ['/nologo', '/target:winexe', '/optimize+', `/win32icon:${ico}`, `/out:${launcher}`, '/r:System.Windows.Forms.dll',
    path.join(__dirname, 'Launcher.cs')], { stdio: 'inherit' });

  // icône du dossier : desktop.ini caché + système, dossier en lecture seule (règle de l'Explorateur)
  const ini = path.join(root, 'desktop.ini');
  if (fs.existsSync(ini)) execFileSync('attrib', ['-s', '-h', ini]);
  fs.writeFileSync(ini, '[.ShellClassInfo]\r\nIconResource=public\\assets\\app.ico,0\r\n[ViewState]\r\nMode=\r\nVid=\r\nFolderType=Generic\r\n', 'ascii');
  execFileSync('attrib', ['+s', '+h', ini]);
  execFileSync('attrib', ['+r', root]);
  console.log('OK :', appExe, '\n     ', launcher, '\n      icône du dossier :', root);
})().catch((e) => { console.error(e); process.exit(1); });
