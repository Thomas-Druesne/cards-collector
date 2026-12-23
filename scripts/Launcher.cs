// Lanceur « Card Collector.exe » à la racine du projet : démarre l'app Electron sans console.
// Compilé par scripts/make-exe.js avec l'icône public/assets/app.ico.
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class Launcher {
  [STAThread]
  static void Main() {
    string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    string exe = Path.Combine(root, @"node_modules\electron\dist\Card Collector.exe");
    if (!File.Exists(exe)) exe = Path.Combine(root, @"node_modules\electron\dist\electron.exe");
    if (!File.Exists(exe)) {
      MessageBox.Show("Electron est introuvable. Lancez « npm install » puis « npm run exe » dans ce dossier.", "Card Collector");
      return;
    }
    var psi = new ProcessStartInfo(exe, "\"" + root + "\"") { WorkingDirectory = root, UseShellExecute = false };
    Process.Start(psi);
  }
}
