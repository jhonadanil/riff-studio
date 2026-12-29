using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using static System.BitConverter;
class Wireless : IDisposable
{
    readonly TcpClient cmd = new(), evt = new();
    readonly IPAddress host;
    readonly int port;
    int id;
    bool opened, transfer;
    public Wireless()
    {
        port = 15740;
        var gateways = NetworkInterface.GetAllNetworkInterfaces().Where(n => n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 && n.OperationalStatus == OperationalStatus.Up)
    .SelectMany(n => n.GetIPProperties().GatewayAddresses).Select(g => g.Address).Where(a => a.AddressFamily == AddressFamily.InterNetwork && a.GetAddressBytes()[0] == 192 && a.GetAddressBytes()[1] == 168).Distinct().ToArray();
        if (gateways.Length != 1)
            throw new IOException("No hay una única puerta de enlace Wi-Fi local. Revisa la conexión directa.");
        host = gateways[0];
    }
    static void Check(bool ok, string reason)
    {
        if (!ok)
            throw new InvalidDataException(reason);
    }
    NetworkStream Open(TcpClient c)
    {
        c.ConnectAsync(host, port).WaitAsync(TimeSpan.FromSeconds(6)).GetAwaiter().GetResult();
        c.NoDelay = true;
        c.ReceiveTimeout = 15000;
        c.SendTimeout = 4000;
        return c.GetStream();
    }
    public static void Send(Stream s, int type, byte[] body) => s.Write([.. GetBytes(body.Length + 8), .. GetBytes(type), .. body]);
    public static (int type, byte[] b) Read(Stream s)
    {
        var h = new byte[8];
        s.ReadExactly(h);
        int size = ToInt32(h);
        Check(size >= 8 && size <= 4194304, "Tamaño de paquete inválido");
        var b = new byte[size - 8];
        s.ReadExactly(b);
        return (ToInt32(h, 4), b);
    }
    public (ushort status, byte[] data) Op(ushort code, params int[] args)
    {
        var s = cmd.GetStream();
        int tx = id++;
        Send(s, 6, [.. GetBytes(1), .. GetBytes(code), .. GetBytes(tx), .. args.SelectMany(n => GetBytes(n))]);
        using var data = new MemoryStream();
        for (int i = 0; i < 256; i++)
        {
            var (kind, b) = Read(s);
            if (kind == 13)
            {
                Send(s, 14, []);
                continue;
            }
            if (kind == 7)
            {
                Check(b.Length >= 6 && ToInt32(b, 2) == tx, "Respuesta fuera de secuencia");
                return (ToUInt16(b), data.ToArray());
            }
            Check(b.Length >= 4 && ToInt32(b) == tx, "Datos fuera de secuencia");
            if (kind == 9)
                continue;
            Check((kind == 10 || kind == 12) && data.Length + b.Length < 8388608, "Datos PTP no válidos");
            data.Write(b, 4, b.Length - 4);
        }
        throw new IOException("Respuesta demasiado larga");
    }
    byte[] Ok(ushort op, params int[] args)
    {
        var r = Op(op, args);
        Check(r.status == 0x2001, $"PTP {op:X4} → {r.status:X4}");
        return r.data;
    }
    public void Open()
    {
        Action<string> log = Console.Error.WriteLine;
        var s = Open(cmd);
        Send(s, 1, [.. Guid.NewGuid().ToByteArray(), .. Encoding.Unicode.GetBytes("SyncCam\0"), .. GetBytes(65536)]);
        var (kind, b) = Read(s);
        Check(kind == 2 && b.Length >= 24, "La cámara no confirmó la conexión PTP/IP.");
        var e = Open(evt);
        Send(e, 3, b[..4]);
        Check(Read(e).type == 4, "La cámara no confirmó el canal de eventos.");
        log("PTP/IP conectado.");
        var info = Ok(0x1001);
        var model = Encoding.Unicode.GetBytes("ZV-E10\0");
        Check(info.AsSpan().IndexOf(model) >= 0 || b.AsSpan().IndexOf(model) >= 0, "No se confirmó el modelo ZV-E10 original.");
        log("Modelo verificado: Sony ZV-E10.");
        int p = 11 + info[8] * 2;
        int count = ToInt32(info, p);
        p += 4;
        Check(count >= 0 && count < 4096 && p + count * 2 <= info.Length, "Lista de funciones inválida");
        var ops = Enumerable.Range(0, count).Select(i => ToUInt16(info, p + 2 * i)).ToHashSet();
        Ok(0x1002, 1);
        opened = true;
        bool remote = ops.Contains(0x9201) && ops.Contains(0x9202);
        log("Control Sony anunciado: " + (remote ? "sí" : "no"));
        if (remote)
        {
            Ok(0x9201, 1, 0, 0);
            Ok(0x9201, 2, 0, 0);
            Ok(0x9202, 0x12c, 1);
            Ok(0x9201, 3, 0, 0);
            Thread.Sleep(600);
        }
        cmd.ReceiveTimeout = 4000;
        _ = Task.Run(() => { try { while (true) { var msg = Read(e); if (msg.type == 13) Send(e, 14, []); } } catch (Exception) { } });
    }
    public int? Battery
    {
        get; private set;
    }
    public int State()
    {
        var b = Ok(0x9209, 0);
        int state = -1;
        for (int i = 0; i + 8 < b.Length; i++)
        {
            if (ToUInt16(b, i) == 0xd218 && ToUInt16(b, i + 2) == 1 && b[i + 4] == 0 && b[i + 7] <= 100)
                Battery = b[i + 7];
            if (ToUInt16(b, i) == 0xd21d && ToUInt16(b, i + 2) == 2 && b[i + 4] == 0)
                state = b[i + 7];
        }
        Check(state == 0 || state == 1, "Estado REC no disponible");
        return state;
    }
    public record Clip(int Handle, string Name, long Size, string Date);
    public List<Clip> Clips()
    {
        var stores = Op(0x1004);
        if (stores.data.Length < 8 || stores.status != 0x2001)
        {
            Ok(0x9212, 2, 1, 0);
            transfer = true;
            for (int i = 0; i < 7; i++)
            {
                Thread.Sleep(600);
                stores = Op(0x1004);
                if (stores.status == 0x2001 && stores.data.Length >= 8)
                    break;
            }
        }
        Check(stores.status == 0x2001 && stores.data.Length >= 8, "Tarjeta no accesible");
        byte[] list=[];
        int last=-1;
        for(int i=0;i<6;i++){
            list=Ok(0x1007, ToInt32(stores.data, 4),0,0);
            if(list.Length>=4 && ToInt32(list)==last && (last>0||i>=4))break;
            last=list.Length>=4?ToInt32(list):-1;
            Thread.Sleep(500);
        }
        Check(list.Length >= 4 && ToInt32(list) >= 0 && ToInt32(list) <= (list.Length - 4) / 4, "Lista incompleta.");
        List<Clip> clips = [];
        for (int i = ToInt32(list); i >= 1; i--)
        {
            int h = ToInt32(list, 4 * i);
            var d = Ok(0x1008, h);
            Check(d.Length >= 53 && d.Length >= 53 + d[52] * 2, "Metadatos incompletos");
            string name = Encoding.Unicode.GetString(d, 53, d[52] * 2).TrimEnd('\0');
            if (string.IsNullOrEmpty(name) && ToUInt16(d,4)==0xb982) name="#"+h;
            else if (!name.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase))
                continue;
            int k = 53 + d[52] * 2;
            string date = k < d.Length && k + 1 + d[k] * 2 <= d.Length ? Encoding.Unicode.GetString(d, k + 1, d[k] * 2).TrimEnd('\0') : "";
            clips.Add(new(h, name, ToUInt32(d, 8), date));
        }
        Console.Error.WriteLine($"SD: {clips.Count} vídeos / {ToInt32(list)}");return clips;
    }
    public static string Key(Clip c) => c.Name + "|" + c.Size + "|" + c.Date;
    public HashSet<string> Catalog()
    {
        try
        {
            return Clips().Select(Key).ToHashSet();
        }
        finally { Back(); }
    }
    public byte[] Preview()
    {
        var d = Ok(0x1009, unchecked((int)0xffffc002));
        for (int i = 0; i < d.Length - 2; i++)
        if (d[i] == 255 && d[i + 1] == 216 && d[i + 2] == 255)
            return d[i..];
        return [];
    }
    public void Back()
    {
        if (transfer)
        {
            Ok(0x9212, 2, 0, 1);
            transfer = false;
            Thread.Sleep(700);
        }
    }
    public void Dispose()
    {
        if (transfer)
            try
            {
                Back();
            }
            catch { }
        if (opened)
            try
            {
                Op(0x1003);
            }
            catch { }
        evt.Dispose();
        cmd.Dispose();
    }
}
