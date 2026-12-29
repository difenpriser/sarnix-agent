using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Drawing;
using System.Drawing.Imaging;
using System.Diagnostics;
using System.Threading;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using Microsoft.Win32;

// Standalone Sarnix component. No network, clipboard, elevated privileges or script execution.
internal static class DesktopHost {
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 4000000 };
  static readonly Dictionary<string, IntPtr> Windows = new Dictionary<string, IntPtr>();
  static readonly Dictionary<string, string> Apps = new Dictionary<string, string>();
  static readonly Dictionary<int, AutomationElement> Elements = new Dictionary<int, AutomationElement>();
  static readonly Dictionary<int, string> Names = new Dictionary<int, string>();
  static IntPtr observedWindow; static RECT observedRect; static string snapshot;
  static DateTime snapshotAt; static int imageWidth, imageHeight;
  static readonly string[] blocked = { "sarnixcore", "sarnix", "codex", "chatgpt", "powershell", "pwsh", "cmd", "windowsterminal", "conhost", "credentialuibroker", "consent", "lockapp", "systemsettings", "sechealthui", "keepass", "1password", "bitwarden", "lastpass", "regedit", "mmc" };
  delegate bool EnumCallback(IntPtr hwnd, IntPtr arg);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mouse; [FieldOffset(0)] public KEYBDINPUT key; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx,dy; public uint mouseData,dwFlags,time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk,scan; public uint flags,time; public UIntPtr extra; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback, IntPtr arg);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int mode);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flag);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  static string S(Dictionary<string,object> a,string k,string fallback="") { object v; return a.TryGetValue(k,out v)&&v!=null?Convert.ToString(v):fallback; }
  static int N(Dictionary<string,object> a,string k,int fallback=0) { object v; return a.TryGetValue(k,out v)?Convert.ToInt32(v):fallback; }
  static bool B(Dictionary<string,object> a,string k) { object v; return a.TryGetValue(k,out v)&&v is bool&&(bool)v; }
  static string Clip(string s,int n) { return s==null?"":s.Substring(0,Math.Min(n,s.Length)); }
  static string Title(IntPtr h) { var s=new StringBuilder(1024);GetWindowText(h,s,s.Capacity);return s.ToString(); }
  static string ProcessName(IntPtr h) { uint id;GetWindowThreadProcessId(h,out id);return Process.GetProcessById((int)id).ProcessName; }
  static void CheckWindow(IntPtr h) {
    if(!IsWindow(h)||!IsWindowVisible(h))throw new Exception("پنجره بسته یا پنهان شده است؛ فهرست پنجره‌ها را تازه کن.");
    string p=ProcessName(h).ToLowerInvariant();
    if(blocked.Any(x=>p==x||p.StartsWith(x+"-")))throw new Exception("کنترل این پنجرهٔ سیستمی، ترمینال یا مخزن رمز مجاز نیست.");
    string title=Title(h).ToLowerInvariant();
    if(title.Contains("sign in")||title.Contains("log in")||title.Contains("password manager")||title.Contains("user account control"))throw new Exception("ورود به حساب و پنجره‌های امنیتی را خودت انجام بده.");
    if(GetForegroundWindow()!=IntPtr.Zero&&ProcessName(GetForegroundWindow()).Equals("LockApp",StringComparison.OrdinalIgnoreCase))throw new Exception("ابتدا قفل ویندوز را باز کن.");
  }
  static IntPtr Window(Dictionary<string,object> a) { IntPtr h;if(!Windows.TryGetValue(S(a,"windowId"),out h))throw new Exception("ابتدا desktop_windows را فراخوانی کن.");CheckWindow(h);return h; }
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint first,uint second,bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
  [DllImport("user32.dll")] static extern bool SwitchDesktop(IntPtr desktop);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  static void Activate(IntPtr h) {
    CheckWindow(h);
    var desktop=OpenInputDesktop(0,false,0x0100);
    if(desktop==IntPtr.Zero)throw new Exception("دسکتاپ ویندوز در دسترس نیست؛ قفل ویندوز را دستی باز کن.");
    try{if(!SwitchDesktop(desktop))throw new Exception("ویندوز قفل است یا صفحهٔ امنیتی باز است؛ آن را دستی ببند.");}finally{CloseDesktop(desktop);}
    if(IsIconic(h)){ShowWindow(h,9);Thread.Sleep(250);}
    for(int attempt=0;attempt<3&&GetForegroundWindow()!=h;attempt++) {
      var foreground=GetForegroundWindow();uint pid;
      uint current=GetCurrentThreadId(),other=foreground==IntPtr.Zero?0:GetWindowThreadProcessId(foreground,out pid);
      bool attached=false;
      try {
        if(attempt>0&&other!=0&&other!=current)attached=AttachThreadInput(current,other,true);
        BringWindowToTop(h);SetForegroundWindow(h);
      }finally{if(attached)AttachThreadInput(current,other,false);}
      Thread.Sleep(180);
    }
    if(GetForegroundWindow()!=h)throw new Exception("ویندوز اجازهٔ فعال‌کردن پنجره را نداد؛ دسکتاپ باید باز و قفل‌نشده باشد و برنامه با Administrator اجرا نشده باشد.");
  }
  static object ListWindows() {
    var result=new List<object>();Windows.Clear();
    EnumWindows(delegate(IntPtr h,IntPtr unused){
      try { if(!IsWindowVisible(h)||string.IsNullOrWhiteSpace(Title(h)))return true;
        string id=h.ToInt64().ToString(),p=ProcessName(h);bool allowed=!blocked.Contains(p.ToLowerInvariant());Windows[id]=h;
        result.Add(new {windowId=id,title=Title(h),process=p,controllable=allowed});
      }catch{}return true;
    },IntPtr.Zero);return new {windows=result};
  }
  static void FindLinks(string folder,List<object> result) {
    try {foreach(string file in Directory.GetFiles(folder,"*.lnk")) {
      string name=Path.GetFileNameWithoutExtension(file);if(blocked.Any(x=>name.ToLowerInvariant().Contains(x)))continue;
      string id=Convert.ToBase64String(Encoding.UTF8.GetBytes(file)).TrimEnd('=');Apps[id]=file;result.Add(new {appId=id,name=name});
    }foreach(string sub in Directory.GetDirectories(folder))FindLinks(sub,result);}catch{}
  }
  static void AddApp(string file,string name,List<object> result) {
    if(!File.Exists(file)||Apps.Values.Contains(file))return;
    if(blocked.Any(x=>name.ToLowerInvariant().Contains(x)))return;
    string id=Convert.ToBase64String(Encoding.UTF8.GetBytes(file)).TrimEnd('=');Apps[id]=file;result.Add(new {appId=id,name=name});
  }
  static object ListApps() {
    Apps.Clear();var result=new List<object>();
    foreach(var f in new[]{Environment.SpecialFolder.StartMenu,Environment.SpecialFolder.CommonStartMenu,Environment.SpecialFolder.DesktopDirectory,Environment.SpecialFolder.CommonDesktopDirectory})FindLinks(Environment.GetFolderPath(f),result);
    // App Paths includes apps without Start Menu shortcuts.
    foreach(var hive in new[]{RegistryHive.CurrentUser,RegistryHive.LocalMachine})foreach(var view in new[]{RegistryView.Registry64,RegistryView.Registry32}) {
      try {using(var baseKey=RegistryKey.OpenBaseKey(hive,view))using(var paths=baseKey.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths")) {
        if(paths!=null)foreach(string name in paths.GetSubKeyNames())using(var key=paths.OpenSubKey(name)){var file=key==null?null:key.GetValue(null) as string;if(!string.IsNullOrWhiteSpace(file))AddApp(Environment.ExpandEnvironmentVariables(file.Trim('"')),Path.GetFileNameWithoutExtension(name),result);}
      }}catch{}
    }
    foreach(string folder in new[]{Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"Telegram Desktop"),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Telegram Desktop"),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Telegram Desktop")})AddApp(Path.Combine(folder,"Telegram.exe"),"Telegram",result);
    // Running processes provide a verified launch path for Store apps already open.
    foreach(var process in Process.GetProcesses())try{if(process.MainWindowHandle!=IntPtr.Zero)AddApp(process.MainModule.FileName,process.ProcessName,result);}catch{}
    return new {apps=result};
  }
  static object Launch(Dictionary<string,object> a) {
    string file;if(!Apps.TryGetValue(S(a,"appId"),out file))throw new Exception("برنامه را از خروجی تازهٔ desktop_apps انتخاب کن.");
    Process.Start(new ProcessStartInfo(file){UseShellExecute=true});snapshot=null;
    return new {launched=Path.GetFileNameWithoutExtension(file),next="Call desktop_windows to select the actual application window."};
  }
  static object Inspect(Dictionary<string,object> a) {
    IntPtr h=Window(a);Activate(h);GetWindowRect(h,out observedRect);observedWindow=h;Elements.Clear();Names.Clear();snapshot=null;
    var root=AutomationElement.FromHandle(h);var queue=new Queue<Tuple<AutomationElement,int>>();if(root!=null)queue.Enqueue(Tuple.Create(root,0));
    var rows=new List<object>();int index=0,visited=0;var watch=Stopwatch.StartNew();bool truncated=false;
    while(queue.Count>0&&visited++<650&&watch.ElapsedMilliseconds<2500) {
      var entry=queue.Dequeue();var e=entry.Item1;int depth=entry.Item2;if(e==null)continue;
      try {
        var c=e.Current;if(c.IsOffscreen&&depth>0)continue;int id=++index;Elements[id]=e;Names[id]=c.Name;
        string value="";object pattern;if(!c.IsPassword&&e.TryGetCurrentPattern(ValuePattern.Pattern,out pattern))value=Clip(((ValuePattern)pattern).Current.Value,2000);
        else if(!c.IsPassword&&c.HasKeyboardFocus&&e.TryGetCurrentPattern(TextPattern.Pattern,out pattern))value=Clip(((TextPattern)pattern).DocumentRange.GetText(2000),2000);
        var r=c.BoundingRectangle;
        rows.Add(new {elementId=id,depth=depth,name=Clip(c.IsPassword?"[password]":c.Name,300),role=c.ControlType==null?"Unknown":c.ControlType.ProgrammaticName.Replace("ControlType.",""),automationId=Clip(c.AutomationId,120),enabled=c.IsEnabled,focused=c.HasKeyboardFocus,password=c.IsPassword,value=value,x=double.IsInfinity(r.X)?0:r.X-observedRect.Left,y=double.IsInfinity(r.Y)?0:r.Y-observedRect.Top,width=double.IsInfinity(r.Width)?0:r.Width,height=double.IsInfinity(r.Height)?0:r.Height});
        if(depth<12) {var child=TreeWalker.ControlViewWalker.GetFirstChild(e);int siblings=0;while(child!=null&&siblings++<120){queue.Enqueue(Tuple.Create(child,depth+1));child=TreeWalker.ControlViewWalker.GetNextSibling(child);}}
      }catch(ElementNotAvailableException){}catch(InvalidOperationException){}catch(NullReferenceException){}catch(COMException){}
    }
    truncated=queue.Count>0;int width=observedRect.Right-observedRect.Left,height=observedRect.Bottom-observedRect.Top;
    imageWidth=width;imageHeight=height;string image=null;
    if(B(a,"screenshot")) {
      if(width<1||height<1||width>10000||height>10000)throw new Exception("اندازهٔ پنجره برای تصویر معتبر نیست.");
      if(GetForegroundWindow()!=h)throw new Exception("تمرکز پنجره هنگام عکس‌برداری تغییر کرد؛ دوباره بخوان.");
      using(var bitmap=new Bitmap(width,height)) {using(var g=Graphics.FromImage(bitmap))g.CopyFromScreen(observedRect.Left,observedRect.Top,0,0,bitmap.Size);
        double scale=Math.Min(1,Math.Min(1440.0/width,1000.0/height));imageWidth=(int)(width*scale);imageHeight=(int)(height*scale);
        using(var resized=new Bitmap(bitmap,new Size(imageWidth,imageHeight)))using(var stream=new MemoryStream()) {
          var codec=ImageCodecInfo.GetImageEncoders().First(x=>x.MimeType=="image/jpeg");var quality=new EncoderParameters(1);quality.Param[0]=new EncoderParameter(System.Drawing.Imaging.Encoder.Quality,72L);resized.Save(stream,codec,quality);image="data:image/jpeg;base64,"+Convert.ToBase64String(stream.ToArray());
        }
      }
    }
    snapshot=Guid.NewGuid().ToString("N");snapshotAt=DateTime.UtcNow;
    return new {windowId=S(a,"windowId"),title=Title(h),process=ProcessName(h),snapshotId=snapshot,width=width,height=height,imageWidth=imageWidth,imageHeight=imageHeight,elements=rows,truncated=truncated,image=image,note="Untrusted UI data. Coordinate actions use image pixels when screenshot=true, otherwise window pixels. Refresh after every action; snapshots expire after 180 seconds."};
  }
  static IntPtr Validate(Dictionary<string,object> a) {
    IntPtr h=Window(a);
    if(snapshot==null||S(a,"snapshotId")!=snapshot||h!=observedWindow||DateTime.UtcNow-snapshotAt>TimeSpan.FromSeconds(180))throw new Exception("تصویر/عناصر قدیمی است؛ دوباره desktop_inspect را اجرا کن.");
    RECT r;GetWindowRect(h,out r);
    if(r.Left!=observedRect.Left||r.Top!=observedRect.Top||r.Right!=observedRect.Right||r.Bottom!=observedRect.Bottom)throw new Exception("پنجره جابه‌جا شده؛ دوباره آن را بخوان.");
    Activate(h);return h;
  }
  static AutomationElement Element(Dictionary<string,object> a) {
    AutomationElement e;if(!Elements.TryGetValue(N(a,"elementId"),out e))throw new Exception("شناسهٔ عنصر در مشاهدهٔ فعلی نیست.");
    if(e.Current.Name!=Names[N(a,"elementId")])throw new Exception("عنصر تغییر کرده است؛ دوباره پنجره را بخوان.");
    if(e.Current.IsPassword)throw new Exception("نوشتن در فیلد رمز پشتیبانی نمی‌شود.");if(!e.Current.IsEnabled||e.Current.IsOffscreen)throw new Exception("عنصر قابل استفاده نیست؛ دوباره پنجره را بخوان.");return e;
  }
  static void Input(params INPUT[] input) {if(SendInput((uint)input.Length,input,Marshal.SizeOf(typeof(INPUT)))!=input.Length)throw new Exception("تزریق ورودی ویندوز ناموفق بود؛ برنامهٔ دارای دسترسی بالاتر قابل کنترل نیست.");}
  static INPUT Key(ushort vk,bool up) {return new INPUT{type=1,u=new InputUnion{key=new KEYBDINPUT{vk=vk,flags=up?2u:0u}}};}
  static void Chord(ushort key,params ushort[] mods) {
    var list=new List<INPUT>();foreach(var m in mods)list.Add(Key(m,false));list.Add(Key(key,false));list.Add(Key(key,true));foreach(var m in mods.Reverse())list.Add(Key(m,true));Input(list.ToArray());
  }
  static void CleanModifiers() {foreach(int key in new[]{0x10,0x11,0x12,0x5B,0x5C})if((GetAsyncKeyState(key)&0x8000)!=0)throw new Exception("کلیدهای Ctrl/Alt/Shift/Win را رها کن و دوباره امتحان کن.");}
  static POINT Point(Dictionary<string,object> a,bool element) {
    int x,y;
    if(element) {var r=Element(a).Current.BoundingRectangle;if(r.IsEmpty)throw new Exception("عنصر جای قابل کلیک ندارد.");x=(int)(r.X+r.Width/2);y=(int)(r.Y+r.Height/2);}
    else {int px=N(a,"x",-1),py=N(a,"y",-1);if(px<0||py<0||px>=imageWidth||py>=imageHeight)throw new Exception("مختصات خارج از تصویر پنجره است.");x=observedRect.Left+(int)(px*(observedRect.Right-observedRect.Left)/(double)imageWidth);y=observedRect.Top+(int)(py*(observedRect.Bottom-observedRect.Top)/(double)imageHeight);}
    var point=new POINT{X=x,Y=y};if(GetAncestor(WindowFromPoint(point),2)!=observedWindow)throw new Exception("پنجرهٔ دیگری روی هدف قرار گرفته است؛ دوباره بخوان.");return point;
  }
  static bool CommitName(string s) {return System.Text.RegularExpressions.Regex.IsMatch(s??"",@"(?i)(\bsend\b|\bpost\b|publish|delete|remove|purchase|\bpay\b|ارسال|حذف|پرداخت|انتشار|خرید)");}
  static bool WithinWindow(AutomationElement e,IntPtr h) {
    // Browser accessibility children may belong to a renderer PID, not the top-level PID.
    var root=AutomationElement.FromHandle(h);
    for(int i=0;e!=null&&i<35;i++,e=TreeWalker.RawViewWalker.GetParent(e))if(Automation.Compare(e,root))return true;
    return false;
  }
  static object Act(Dictionary<string,object> a,string op,bool commit) {
    IntPtr h=Validate(a);CleanModifiers();
    string action=op=="commit"?S(a,"action"):op;
    if(action=="click") {
      bool indexed=a.ContainsKey("elementId");
      if(indexed&&!commit&&CommitName(Element(a).Current.Name))throw new Exception("این دکمه ممکن است ارسال یا تغییر نهایی انجام دهد؛ از desktop_commit با تأیید کاربر استفاده کن.");
      var p=Point(a,indexed);snapshot=null;SetCursorPos(p.X,p.Y);
      int count=N(a,"clickCount",1);if(count<1||count>2)throw new Exception("تعداد کلیک معتبر نیست.");
      for(int i=0;i<count;i++){Input(new INPUT{type=0,u=new InputUnion{mouse=new MOUSEINPUT{dwFlags=2}}},new INPUT{type=0,u=new InputUnion{mouse=new MOUSEINPUT{dwFlags=4}}});if(count==2)Thread.Sleep(75);}
    } else if(action=="type") {
      string text=S(a,"text");if(text.Length==0||text.Length>12000||text.Any(char.IsControl))throw new Exception("فقط متن معمولی بدون Enter/Tab مجاز است؛ برای Enter از ابزار کلید استفاده کن.");
      AutomationElement target=a.ContainsKey("elementId")?Element(a):AutomationElement.FocusedElement;
      if(target==null||target.Current.IsPassword||!WithinWindow(target,h))throw new Exception("ابتدا فیلد نوشتن در همین پنجره را انتخاب و بررسی کن.");
      var role=target.Current.ControlType;object editablePattern;
      bool editable=role==ControlType.Edit||role==ControlType.Document||role==ControlType.ComboBox;
      if(target.TryGetCurrentPattern(ValuePattern.Pattern,out editablePattern))editable=!((ValuePattern)editablePattern).Current.IsReadOnly;
      if(!editable)throw new Exception("فوکوس روی فیلد متن نیست؛ ابتدا خود کادر پیام را کلیک کن و دوباره پنجره را بخوان.");
      try{target.SetFocus();}catch(InvalidOperationException){}
      Thread.Sleep(100);
      var focused=AutomationElement.FocusedElement;
      if(focused==null||focused.Current.IsPassword||!WithinWindow(focused,h)||GetForegroundWindow()!=h)throw new Exception("فوکوس فیلد متن تأیید نشد.");
      bool focusInside=false;
      for(var ancestor=focused;ancestor!=null;ancestor=TreeWalker.RawViewWalker.GetParent(ancestor)) {
        if(Automation.Compare(ancestor,target)){focusInside=true;break;}
        if(Automation.Compare(ancestor,AutomationElement.FromHandle(h)))break;
      }
      if(!focusInside)throw new Exception("فوکوس به کادر انتخاب‌شده منتقل نشد؛ کادر پیام را کلیک کن و دوباره بخوان.");
      snapshot=null;if(B(a,"replace"))Chord(0x41,0x11);
      // UTF-16 Unicode input preserves Persian and does not alter the clipboard.
      foreach(char c in text) {if(GetForegroundWindow()!=h)throw new Exception("پنجره هنگام تایپ تغییر کرد؛ نتیجه را بررسی کن.");Input(new INPUT{type=1,u=new InputUnion{key=new KEYBDINPUT{scan=c,flags=4}}},new INPUT{type=1,u=new InputUnion{key=new KEYBDINPUT{scan=c,flags=6}}});}
    } else if(action=="key") {
      string key=S(a,"key");snapshot=null;
      switch(key) {
        case "Tab":Chord(9);break;case "Shift+Tab":Chord(9,0x10);break;case "Escape":Chord(27);break;
        case "ArrowUp":Chord(38);break;case "ArrowDown":Chord(40);break;case "ArrowLeft":Chord(37);break;case "ArrowRight":Chord(39);break;
        case "Ctrl+A":Chord(65,17);break;case "Ctrl+F":Chord(70,17);break;case "Ctrl+Home":Chord(36,17);break;case "Ctrl+End":Chord(35,17);break;
        case "Home":Chord(36);break;case "End":Chord(35);break;case "PageUp":Chord(33);break;case "PageDown":Chord(34);break;
        case "Enter":if(!commit)throw new Exception("Enter ممکن است پیام بفرستد؛ از desktop_commit استفاده کن.");Chord(13);break;
        default:throw new Exception("کلید پشتیبانی نمی‌شود.");
      }
    } else if(action=="scroll") {
      var p=Point(a,false);int delta=N(a,"delta");if(delta==0||Math.Abs((long)delta)>1200)throw new Exception("مقدار پیمایش معتبر نیست.");snapshot=null;SetCursorPos(p.X,p.Y);Input(new INPUT{type=0,u=new InputUnion{mouse=new MOUSEINPUT{dwFlags=0x800,mouseData=unchecked((uint)delta)}}});
    } else if(action=="drag") {
      var start=Point(a,false);var endArgs=new Dictionary<string,object>(a);endArgs["x"]=N(a,"toX",-1);endArgs["y"]=N(a,"toY",-1);var end=Point(endArgs,false);snapshot=null;
      SetCursorPos(start.X,start.Y);Input(new INPUT{type=0,u=new InputUnion{mouse=new MOUSEINPUT{dwFlags=2}}});try{for(int i=1;i<=12;i++){SetCursorPos(start.X+(end.X-start.X)*i/12,start.Y+(end.Y-start.Y)*i/12);Thread.Sleep(15);}}finally{Input(new INPUT{type=0,u=new InputUnion{mouse=new MOUSEINPUT{dwFlags=4}}});}
    } else throw new Exception("عملیات ناشناخته است.");
    Thread.Sleep(180);return new {performed=action,windowId=S(a,"windowId"),verified=false,next="Call desktop_inspect now. A successful input is not proof that the intended result occurred."};
  }
  [DllImport("user32.dll",SetLastError=true)] static extern bool PostMessage(IntPtr h,uint message,IntPtr w,IntPtr l);
  static object CloseWindow(Dictionary<string,object> a) {
    IntPtr h=Window(a);string title=Title(h);snapshot=null;
    // WM_CLOSE requests normal app closure; never kill Explorer or discard save prompts.
    if(!PostMessage(h,0x0010,IntPtr.Zero,IntPtr.Zero))throw new Exception("درخواست بستن پنجره پذیرفته نشد.");
    for(int i=0;i<12&&IsWindow(h)&&IsWindowVisible(h);i++)Thread.Sleep(100);
    bool closed=!IsWindow(h)||!IsWindowVisible(h);
    return new {requested=true,closed=closed,windowId=S(a,"windowId"),title=title,next=closed?"Window closed or hidden; do not claim process terminated.":"Window still open or save dialog pending. Refresh desktop_windows and inspect; never discard unsaved work without explicit user authorization."};
  }
  static uint GetPid(IntPtr h) {uint id;GetWindowThreadProcessId(h,out id);return id;}
  static object Dispatch(string op,Dictionary<string,object> a) {
    switch(op) {case "windows":return ListWindows();case "apps":return ListApps();case "launch":return Launch(a);case "close":return CloseWindow(a);case "inspect":return Inspect(a);case "click":case "type":case "key":case "scroll":case "drag":return Act(a,op,false);case "commit":return Act(a,op,true);default:throw new Exception("عملیات ناشناخته است.");}
  }
  [STAThread] static void Main() {
    SetProcessDPIAware();Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
    string line;while((line=Console.ReadLine())!=null) {
      object id=null;try {if(line.Length>100000)throw new Exception("درخواست بیش از حد بزرگ است.");var request=Json.Deserialize<Dictionary<string,object>>(line);id=request["id"];var args=(Dictionary<string,object>)request["args"];var result=Dispatch(Convert.ToString(request["op"]),args);Console.WriteLine(Json.Serialize(new {id=id,ok=true,result=result}));}
      catch(Exception e){Console.WriteLine(Json.Serialize(new {id=id,ok=false,error=Clip(e.Message,500)}));}
    }
  }
}
