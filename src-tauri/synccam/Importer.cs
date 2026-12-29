class Importer {    public static string[] Cards() => DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Removable && d.IsReady)
    .Select(d => Path.Combine(d.Name, "PRIVATE", "M4ROOT", "CLIP")).Where(Directory.Exists).ToArray();
    public static string CableCopy(string card, HashSet<string> before, string audioFile,  IProgress<int> progress = null,double duration=0)
    {
        var seen = before.Where(x=>!x.StartsWith("#")).Select(x => x.Split('|')[0]).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var files = Directory.GetFiles(card, "*.MP4");
        if (!seen.IsSubsetOf(files.Select(Path.GetFileName)))
            throw new IOException("La tarjeta no coincide con la de la Sony.");
        var fresh = files.Where(f => !seen.Contains(Path.GetFileName(f))).ToArray();
        // Algunas sesiones devuelven sólo el identificador de los objetos de vídeo.
        // Exigir un único incremento, fecha inequívoca y duración acorde con REC.
        if (before.Count>seen.Count){
            var latest=fresh.OrderByDescending(File.GetLastWriteTimeUtc).Take(2).ToArray();
            if(files.Length!=before.Count+1 || latest.Length==0 ||
                (latest.Length>1 && File.GetLastWriteTimeUtc(latest[0])==File.GetLastWriteTimeUtc(latest[1])) ||
                duration<=0 || Math.Abs(Seconds(latest[0])-duration)>2)
                throw new IOException("No se pudo identificar la toma por cantidad, fecha y duración. Revisa la SD.");
            fresh=[latest[0]];
        }
        if (fresh.Length != 1)
            throw new IOException("No hay una única toma nueva en la SD. Comprueba que sea la misma tarjeta.");
        var local = Path.ChangeExtension(audioFile, "sony.mp4");
        var tmp = local + "." + Guid.NewGuid() + ".partial";
        try
        {
            if (!File.Exists(local))
            {
                using (var input = File.OpenRead(fresh[0]))
                using (var output = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write))
                {
                    if (input.Length == 0)
                        throw new IOException("La Sony sigue guardando el vídeo.");
                    byte[] buf = new byte[1024 * 1024];
                    int n, last = -1;
                    while ((n = input.Read(buf)) > 0)
                    {
                        output.Write(buf, 0, n);
                        int pct = (int)(input.Position * 99 / input.Length);
                        if (last != pct)
                            progress?.Report(last = pct);
                    }
                    if (output.Length != input.Length)
                        throw new IOException("Copia incompleta.");
                }
                File.Move(tmp, local);
            }
            if (new FileInfo(local).Length != new FileInfo(fresh[0]).Length)
                throw new IOException("El vídeo local es diferente.");
            progress?.Report(100);
        }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
        return local;
    }
    static double Seconds(string path){
        var bundled=Path.Combine(AppContext.BaseDirectory,"ffmpeg.exe");
        var info=new System.Diagnostics.ProcessStartInfo(File.Exists(bundled)?bundled:"ffmpeg"){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true
        };
        foreach(string arg in new[]{"-nostdin","-hide_banner","-i",path}) info.ArgumentList.Add(arg);
        using var proc=System.Diagnostics.Process.Start(info);
        var text=proc.StandardError.ReadToEnd();
        proc.WaitForExit();
        var match=System.Text.RegularExpressions.Regex.Match(text,@"Duration: (\d+:\d+:\d+\.\d+)");
        if(!match.Success || !TimeSpan.TryParse(match.Groups[1].Value,System.Globalization.CultureInfo.InvariantCulture,out var length))throw new IOException("No se pudo verificar la duración de la toma.");
        return length.TotalSeconds;
    }
}
