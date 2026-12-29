using System.Globalization;
class Sync
{
    static double[] Read(string path)
    {
        using var p = Program.Run(["-v", "error", "-i", path, "-map", "0:a:0", "-t", "60", "-ac", "1", "-ar", "4000", "-af", "highpass=f=100", "-f", "s16le", "-"], true);
        using var m = new MemoryStream();
        p.StandardOutput.BaseStream.CopyTo(m);
        p.WaitForExit();
        if (p.ExitCode != 0 || m.Length < 24000)
            throw new IOException("Cada pista necesita al menos 3 s de audio.");
        var b = m.ToArray();
        return Enumerable.Range(0, b.Length / 2).Select(i => (double)BitConverter.ToInt16(b, i * 2)).ToArray();
    }
    static double[] Env(double[] x) => x.Chunk(20).Select(c => Math.Log(1 + Math.Sqrt(c.Average(v => v * v)))).ToArray();
    static double Score(double[] x, double[] y, int lag)
    {
        int i = Math.Max(0, -lag), j = i + lag, n = Math.Min(x.Length - i, y.Length - j);
        if (n < Math.Min(x.Length, y.Length) * 0.65)
            return -1;
        double a = 0, b = 0, c = 0, d = 0, e = 0;
        for (int k = 0; k < n; k++)
        {
            double u = x[i + k], v = y[j + k];
            a += u;
            b += v;
            c += u * v;
            d += u * u;
            e += v * v;
        }
        return (c - a * b / n) / Math.Sqrt(Math.Max(1e-10, (d - a * a / n) * (e - b * b / n)));
    }
    public static int Detect(string video, string wav)
    {
        var x = Read(video);
        var y = Read(wav);
        var a = Env(x);
        var b = Env(y);
        var peaks = Enumerable.Range(-1000, 2001).Select(k => (k, r: Score(a, b, k))).OrderByDescending(t => t.r).ToArray();
        var best = peaks[0];
        Console.Error.WriteLine($"Correlación {best.r:F3}, candidato {best.k * 5} ms");
        if (best.r < 0.5 || best.r - peaks.First(t => Math.Abs(t.k - best.k) > 20).r < 0.055)
            throw new InvalidDataException("Sin coincidencia fiable entre las pistas.");
        var fine = Enumerable.Range(best.k * 20 - 40, 81).Select(k => (k, r: Math.Abs(Score(x, y, k)))).MaxBy(t => t.r);
        int lag = fine.r > 0.15 ? fine.k : best.k * 20;
        return lag;
    }
}
