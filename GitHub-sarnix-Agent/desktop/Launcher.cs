using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Reflection;
[assembly: AssemblyTitle("Sarnix")]
[assembly: AssemblyProduct("Sarnix Desktop")]
[assembly: AssemblyDescription("Sarnix personal voice assistant")]
[assembly: AssemblyVersion("0.2.0.0")]
internal static class Launcher {
  [STAThread] static void Main() {
    string root=AppDomain.CurrentDomain.BaseDirectory;
    string core=Path.Combine(root,"SarnixCore.exe");
    try {
      if(!File.Exists(core)||!Directory.Exists(Path.Combine(root,"resources","app")))throw new Exception("Extract the complete Sarnix-Desktop ZIP before running Sarnix.exe.");
      var start=new ProcessStartInfo(core){WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true};
      start.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
      Process.Start(start);
    }catch(Exception error){MessageBox.Show(error.Message,"Sarnix",MessageBoxButtons.OK,MessageBoxIcon.Error);}
  }
}
