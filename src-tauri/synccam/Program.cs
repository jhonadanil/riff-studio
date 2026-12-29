using System.Diagnostics;
using System.Text.Json;

class Program {
    static volatile bool hidden;
    static void Send(string kind, object value=null) {
        Console.WriteLine(JsonSerializer.Serialize(new {kind,value}));
    }
    public static Process Run(string[] args,bool pipe){
        var exe=Path.Combine(AppContext.BaseDirectory,"ffmpeg.exe");
        var info=new ProcessStartInfo(File.Exists(exe)?exe:"ffmpeg"){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=pipe
        };
        info.ArgumentList.Add("-nostdin");
        foreach(var arg in args)info.ArgumentList.Add(arg);
        return Process.Start(info);
    }
    sealed class Meter:IProgress<int>{
        public void Report(int n)=>Send("progress",n);
    }
    static HashSet<string> MonitorCamera(Func<bool> closed, out double duration){
        var watch=new Stopwatch();
        HashSet<string> before;
        using(var reader=new Wireless()){
            reader.Open();
            if(reader.State()!=0)throw new IOException("Detén la Sony antes de conectarla.");
            Send("status","Leyendo la tarjeta…");
            before=reader.Catalog();
        }
        if(closed())throw new OperationCanceledException();
        Send("status","Preparando la vista previa…");
        Thread.Sleep(1200);
        using var cam=new Wireless();
        cam.Open();
        if(cam.State()!=0)throw new IOException("Espera al aviso de conexión antes de grabar.");
        Send("ready");
        bool recording=false, preview=true;
        int misses=0,invalid=0;
        while(true){
            if(closed())throw new OperationCanceledException();
            int state; try {state=cam.State();invalid=0;} catch(InvalidDataException) when(++invalid<4){Thread.Sleep(100);continue;}
            if(state==1&&!recording){watch.Start();recording=true;Send("start");}
            if(state==0&&recording){duration=watch.Elapsed.TotalSeconds;Send("stop");return before;}
            if(preview&&!hidden&&!recording){
                try{
                    var frame=cam.Preview();
                    if(frame.Length>0){Send("frame",Convert.ToBase64String(frame));misses=0;}
                    else if(++misses>=25)preview=false;
                }catch(InvalidDataException){if(++misses>=25)preview=false;else Thread.Sleep(150);}
                if(!preview)Send("status","Sin vista previa · Pulsa REC en la Sony");
            }
            Thread.Sleep(recording?85:65);
        }
    }
    static void Main(){
        Console.OutputEncoding=new System.Text.UTF8Encoding(false);
        var input=new System.Collections.Concurrent.BlockingCollection<string>();
        _=Task.Run(()=>{while(Console.ReadLine() is string line){
            if(line=="hide"||line=="show") hidden=line=="hide";
            else input.Add(line);
        } input.CompleteAdding();});
        string reference=null;
        try{
            var before=MonitorCamera(()=>input.IsAddingCompleted,out double duration);
            string folder=Directory.CreateDirectory(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyVideos),"Riff Studio","Sony")).FullName;
            reference=Path.Combine(folder,$"Sony-{DateTime.Now:yyyyMMdd-HHmmss}-{Guid.NewGuid():N}.wav");
            Send("usb",reference);
            string mode=input.Take();
            string local;
            while(true){
                try{
                    if(input.IsAddingCompleted)return;
                    var cards=Importer.Cards();
                    if(cards.Length==0){Thread.Sleep(800);continue;}
                    if(cards.Length!=1)throw new IOException("Conecta solo la tarjeta de la Sony.");
                    local=Importer.CableCopy(cards[0],before,reference,new Meter(),duration);
                    break;
                }catch(IOException ex){Send("retry",ex.Message);if(input.Take()!="retry")return;}
            }
            double? offset=null;
            if(mode=="reference"){
                try{offset=-Sync.Detect(local,reference)/4000d;}
                catch(Exception ex){Console.Error.WriteLine(ex.Message);}
            }
            Send("result",new {path=local,offset});
        }catch(Exception ex){if(!input.IsAddingCompleted)Send("error",ex.Message);}
        finally{if(reference!=null&&File.Exists(reference))File.Delete(reference);}
    }
}
