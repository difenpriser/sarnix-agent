using System;
using System.Text;
using System.IO;
using System.Threading;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;

// Small dependency-free Windows microphone bridge. Recognition is provided by Vosk.
internal static class VoiceHost {
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern void vosk_set_log_level(int value);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern IntPtr vosk_model_new(byte[] path);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern void vosk_model_free(IntPtr model);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern IntPtr vosk_recognizer_new(IntPtr model, float sampleRate);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern int vosk_recognizer_accept_waveform(IntPtr recognizer, byte[] data, int length);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern IntPtr vosk_recognizer_result(IntPtr recognizer);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern IntPtr vosk_recognizer_partial_result(IntPtr recognizer);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern IntPtr vosk_recognizer_final_result(IntPtr recognizer);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern void vosk_recognizer_reset(IntPtr recognizer);
  [DllImport("libvosk", CallingConvention=CallingConvention.Cdecl)] static extern void vosk_recognizer_free(IntPtr recognizer);
  [DllImport("kernel32.dll")] static extern bool SetDefaultDllDirectories(uint flags);
  delegate void WaveCallback(IntPtr wave, uint message, IntPtr instance, IntPtr param1, IntPtr param2);
  [StructLayout(LayoutKind.Sequential)] struct WaveFormat { public ushort format,channels; public uint rate,bytesPerSecond; public ushort alignment,bits,extra; }
  [StructLayout(LayoutKind.Sequential)] struct WaveHeader { public IntPtr data; public uint length,recorded; public UIntPtr user; public uint flags,loops; public IntPtr next; public UIntPtr reserved; }
  [DllImport("winmm.dll")] static extern uint waveInOpen(out IntPtr handle, uint device, ref WaveFormat format, WaveCallback callback, IntPtr instance, uint flags);
  [DllImport("winmm.dll")] static extern uint waveInPrepareHeader(IntPtr h,IntPtr header,uint size);
  [DllImport("winmm.dll")] static extern uint waveInUnprepareHeader(IntPtr h,IntPtr header,uint size);
  [DllImport("winmm.dll")] static extern uint waveInAddBuffer(IntPtr h,IntPtr header,uint size);
  [DllImport("winmm.dll")] static extern uint waveInStart(IntPtr h);
  [DllImport("winmm.dll")] static extern uint waveInStop(IntPtr h);
  [DllImport("winmm.dll")] static extern uint waveInReset(IntPtr h);
  [DllImport("winmm.dll")] static extern uint waveInClose(IntPtr h);
  [DllImport("winmm.dll")] static extern uint waveInGetNumDevs();
  static volatile bool running=true,paused=false,resetRequested=false,flushRequested=false;
  static readonly BlockingCollection<IntPtr> queue=new BlockingCollection<IntPtr>();
  static readonly WaveCallback callback=OnWave;
  static readonly uint headerSize=(uint)Marshal.SizeOf(typeof(WaveHeader));
  // Vosk formats results across several lines; the desktop bridge uses NDJSON.
  // Preserve escaped newlines inside JSON strings and remove formatting whitespace only.
  static void Emit(string json) { Console.WriteLine(json.Replace("\r", "").Replace("\n", "")); }
  static string Utf8(IntPtr p) { if(p==IntPtr.Zero)return "{}";int n=0;while(Marshal.ReadByte(p,n)!=0)n++;byte[] b=new byte[n];Marshal.Copy(p,b,0,n);return Encoding.UTF8.GetString(b); }
  static void Check(uint result,string operation) { if(result!=0)throw new InvalidOperationException(operation+" failed (MMRESULT "+result+"). Check Windows microphone access and recording device."); }
  static void OnWave(IntPtr wave,uint message,IntPtr instance,IntPtr p,IntPtr p2) {
    if(message!=0x3C0||p==IntPtr.Zero)return;
    try {
      // Calling waveInAddBuffer from a waveIn callback can deadlock WinMM.
      // Only queue the completed header; the worker owns copying and requeueing.
      if(running)queue.TryAdd(p);
    } catch { running=false; }
  }
  static int Main(string[] args) {
    Console.OutputEncoding=new UTF8Encoding(false);
    Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true});
    IntPtr model=IntPtr.Zero,rec=IntPtr.Zero,wave=IntPtr.Zero;
    IntPtr[] headers=new IntPtr[6],buffers=new IntPtr[6];
    bool capture=Array.IndexOf(args,"--capture")>=0;MemoryStream recording=new MemoryStream();int silentBytes=0;bool heardSpeech=false;
    try {
      if(args.Length<1)throw new Exception("Model directory argument is required.");
      SetDefaultDllDirectories(0x1000);vosk_set_log_level(-1);
      if(!capture){model=vosk_model_new(Encoding.UTF8.GetBytes(Path.GetFullPath(args[0])+"\0"));
      if(model==IntPtr.Zero)throw new Exception("Cannot load the bundled Persian model.");
      rec=vosk_recognizer_new(model,16000);if(rec==IntPtr.Zero)throw new Exception("Cannot create the recognizer.");}
      if(Array.IndexOf(args,"--self-test")>=0) {byte[] silence=new byte[32000];vosk_recognizer_accept_waveform(rec,silence,silence.Length);Emit("{\"type\":\"self-test\",\"ok\":true,\"devices\":"+waveInGetNumDevs()+"}");return 0;}
      if(Array.IndexOf(args,"--transcribe")>=0) {
        int index=Array.IndexOf(args,"--transcribe");byte[] audio=File.ReadAllBytes(args[index+1]);
        // Validation fixture must be a mono 16 kHz PCM WAV or headerless PCM stream.
        int start=audio.Length>44&&Encoding.ASCII.GetString(audio,0,4)=="RIFF"?44:0;
        for(int i=start;i<audio.Length;i+=6400){int length=Math.Min(6400,audio.Length-i);byte[] block=new byte[length];Array.Copy(audio,i,block,0,length);if(vosk_recognizer_accept_waveform(rec,block,length)!=0)Emit(Utf8(vosk_recognizer_result(rec)));}
        byte[] tail=new byte[64000];vosk_recognizer_accept_waveform(rec,tail,tail.Length);Emit(Utf8(vosk_recognizer_result(rec)));return 0;
      }
      Thread input=new Thread(delegate(){try {string line;while((line=Console.ReadLine())!=null){if(line=="STOP")break;if(line=="PAUSE")paused=true;if(line=="RESUME"){resetRequested=true;paused=false;}if(line=="RESET")resetRequested=true;if(line=="FLUSH")flushRequested=true;}}finally{running=false;}});input.IsBackground=true;input.Start();
      WaveFormat format=new WaveFormat {format=1,channels=1,rate=16000,bytesPerSecond=32000,alignment=2,bits=16,extra=0};
      Check(waveInOpen(out wave,0xFFFFFFFF,ref format,callback,IntPtr.Zero,0x30000),"Microphone open");
      for(int i=0;i<headers.Length;i++){
        buffers[i]=Marshal.AllocHGlobal(6400);headers[i]=Marshal.AllocHGlobal((int)headerSize);
        Marshal.StructureToPtr(new WaveHeader {data=buffers[i],length=6400},headers[i],false);
        Check(waveInPrepareHeader(wave,headers[i],headerSize),"Prepare buffer");Check(waveInAddBuffer(wave,headers[i],headerSize),"Queue buffer");
      }
      Check(waveInStart(wave),"Microphone start");Emit("{\"type\":\"ready\"}");int counter=0;
      while(running){
        if(resetRequested){if(capture){recording.SetLength(0);silentBytes=0;heardSpeech=false;}else vosk_recognizer_reset(rec);resetRequested=false;}
        if(flushRequested){if(capture){if(heardSpeech)EmitAudio(recording);else Emit("{\"type\":\"no_speech\"}");recording.SetLength(0);heardSpeech=false;silentBytes=0;}else{Emit(Utf8(vosk_recognizer_final_result(rec)));vosk_recognizer_reset(rec);}flushRequested=false;}
        IntPtr completed;if(!queue.TryTake(out completed,100))continue;
        WaveHeader header=(WaveHeader)Marshal.PtrToStructure(completed,typeof(WaveHeader));
        byte[] data=new byte[(int)header.recorded];if(data.Length>0)Marshal.Copy(header.data,data,0,data.Length);
        Check(waveInAddBuffer(wave,completed,headerSize),"Requeue microphone buffer");
        if(paused||data.Length==0)continue;
        if(capture){
          double energy=0;for(int i=0;i+1<data.Length;i+=2){short sample=(short)(data[i]|data[i+1]<<8);energy+=(double)sample*sample;}
          double rms=Math.Sqrt(energy/Math.Max(1,data.Length/2));
          Emit("{\"type\":\"level\",\"value\":"+Math.Min(1,rms/8000).ToString("0.000",System.Globalization.CultureInfo.InvariantCulture)+"}");
          recording.Write(data,0,data.Length);if(rms>160){heardSpeech=true;silentBytes=0;}else silentBytes+=data.Length;
          if((heardSpeech&&silentBytes>=38400)||recording.Length>=640000){if(heardSpeech)EmitAudio(recording);else Emit("{\"type\":\"no_speech\"}");recording.SetLength(0);heardSpeech=false;silentBytes=0;paused=true;}
          continue;
        }
        if(counter++%2==0){double sum=0;for(int i=0;i+1<data.Length;i+=2){short sample=(short)(data[i]|data[i+1]<<8);sum+=(double)sample*sample;}double level=Math.Min(1,Math.Sqrt(sum/Math.Max(1,data.Length/2))/8000);Emit("{\"type\":\"level\",\"value\":"+level.ToString("0.000",System.Globalization.CultureInfo.InvariantCulture)+"}");}
        if(vosk_recognizer_accept_waveform(rec,data,data.Length)!=0)Emit(Utf8(vosk_recognizer_result(rec)));
        else if(counter%2==0)Emit(Utf8(vosk_recognizer_partial_result(rec)));
      }
      return 0;
    } catch(Exception e){Emit("{\"type\":\"error\",\"message\":\""+e.Message.Replace("\\","\\\\").Replace("\"","\\\"").Replace("\r"," ").Replace("\n"," ")+"\"}");return 1;}
    finally {
      running=false;if(wave!=IntPtr.Zero){waveInStop(wave);waveInReset(wave);Thread.Sleep(50);for(int i=0;i<headers.Length;i++)if(headers[i]!=IntPtr.Zero){waveInUnprepareHeader(wave,headers[i],headerSize);Marshal.FreeHGlobal(headers[i]);Marshal.FreeHGlobal(buffers[i]);}waveInClose(wave);}
      if(rec!=IntPtr.Zero)vosk_recognizer_free(rec);if(model!=IntPtr.Zero)vosk_model_free(model);
    }
  }
  static void EmitAudio(MemoryStream recording){
    byte[] pcm=recording.ToArray();using(MemoryStream wav=new MemoryStream())using(BinaryWriter writer=new BinaryWriter(wav)){
      writer.Write(Encoding.ASCII.GetBytes("RIFF"));writer.Write(36+pcm.Length);writer.Write(Encoding.ASCII.GetBytes("WAVEfmt "));writer.Write(16);writer.Write((short)1);writer.Write((short)1);writer.Write(16000);writer.Write(32000);writer.Write((short)2);writer.Write((short)16);writer.Write(Encoding.ASCII.GetBytes("data"));writer.Write(pcm.Length);writer.Write(pcm);writer.Flush();Emit("{\"type\":\"audio\",\"wav\":\""+Convert.ToBase64String(wav.ToArray())+"\"}");
    }
  }
}
