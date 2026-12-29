// or-auto 模擬測試用的假 Windows 視窗與假 UI 自動化（只在測試裡用，全部假資料）。
// test/or-auto-sim-test.js 用 pwsh 把 or-auto.ps1 的 Add-Type 換成這個檔，從頭到尾跑一遍流程。
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace System.Windows {
  public struct Rect {
    public double X, Y, Width, Height; public bool IsEmpty;
    public double Right { get { return X + Width; } }
    public Rect(double x, double y, double w, double h) { X = x; Y = y; Width = w; Height = h; IsEmpty = false; }
  }
}

namespace System.Windows.Automation {
  public enum TreeScope { Element = 1, Children = 2, Descendants = 4, Subtree = 7 }
  public class AutomationProperty { public string N; public AutomationProperty(string n) { N = n; } }
  public class AutomationPattern { public string N; public AutomationPattern(string n) { N = n; } }
  public class ControlType {
    public string ProgrammaticName; ControlType(string n) { ProgrammaticName = "ControlType." + n; }
    public static readonly ControlType ComboBox = new ControlType("ComboBox"), Edit = new ControlType("Edit"), Text = new ControlType("Text"),
      Button = new ControlType("Button"), ListItem = new ControlType("ListItem"), MenuItem = new ControlType("MenuItem"), Window = new ControlType("Window");
  }
  public abstract class Condition { public abstract bool M(AutomationElement e); }
  public class PropertyCondition : Condition {
    AutomationProperty p; object v;
    public PropertyCondition(AutomationProperty p, object v) { this.p = p; this.v = v; }
    public override bool M(AutomationElement e) { return p.N == "Name" ? e.Name == (string)v : object.ReferenceEquals(e.Type, v); }
  }
  public class AndCondition : Condition {
    Condition[] cs; public AndCondition(params Condition[] cs) { this.cs = cs; }
    public override bool M(AutomationElement e) { foreach (var c in cs) if (!c.M(e)) return false; return true; }
  }
  public class AutomationElementCollection : IEnumerable {
    List<AutomationElement> l; public AutomationElementCollection(List<AutomationElement> l) { this.l = l; }
    public int Count { get { return l.Count; } }
    public AutomationElement this[int i] { get { return l[i]; } }
    public IEnumerator GetEnumerator() { return l.GetEnumerator(); }
  }
  public struct ElInfo { public string Name; public ControlType ControlType; public System.Windows.Rect BoundingRectangle; }
  public class AutomationElement {
    public static readonly AutomationProperty NameProperty = new AutomationProperty("Name"), ControlTypeProperty = new AutomationProperty("ControlType");
    public static Dictionary<long, AutomationElement> ByHwnd = new Dictionary<long, AutomationElement>();
    public string Name = ""; public ControlType Type; public System.Windows.Rect R; public string Value = ""; public bool ReadOnly = false;
    public List<AutomationElement> Kids = new List<AutomationElement>(); public AutomationElement Parent; public string Act = "";
    public AutomationElement(string name, ControlType t, double x, double y, double w, double h) { Name = name; Type = t; R = new System.Windows.Rect(x, y, w, h); }
    public AutomationElement Add(AutomationElement k) { k.Parent = this; Kids.Add(k); return k; }
    public ElInfo Current { get { return new ElInfo { Name = Name, ControlType = Type, BoundingRectangle = R }; } }
    public static AutomationElement FromHandle(IntPtr h) {
      AutomationElement e; if (!ByHwnd.TryGetValue((long)h, out e)) throw new InvalidOperationException("no element for hwnd " + h); return e;
    }
    void Walk(Condition c, List<AutomationElement> o) { foreach (var k in Kids) { if (c.M(k)) o.Add(k); k.Walk(c, o); } }
    public AutomationElementCollection FindAll(TreeScope s, Condition c) { var o = new List<AutomationElement>(); Walk(c, o); return new AutomationElementCollection(o); }
    public bool TryGetCurrentPattern(AutomationPattern p, out object o) {
      o = null;
      bool combo = Type == ControlType.ComboBox, edit = Type == ControlType.Edit;
      if (p.N == "Value" && (combo || edit)) o = new ValuePattern(this);
      else if (p.N == "ExpandCollapse" && combo) o = new ExpandCollapsePattern(this);
      else if (p.N == "SelectionItem" && Type == ControlType.ListItem) o = new SelectionItemPattern(this);
      else if (p.N == "Invoke" && (Type == ControlType.Button || Type == ControlType.MenuItem)) o = new InvokePattern(this);
      return o != null;
    }
  }
  public struct ValueInfo { public string Value; public bool IsReadOnly; }
  public class ValuePattern {
    public static readonly AutomationPattern Pattern = new AutomationPattern("Value");
    AutomationElement e; public ValuePattern(AutomationElement e) { this.e = e; }
    public ValueInfo Current { get { return new ValueInfo { Value = e.Value, IsReadOnly = e.ReadOnly }; } }
    public void SetValue(string v) { if (e.ReadOnly) throw new InvalidOperationException("read only"); e.Value = v; Sim.Ev("set " + e.Act + "=" + v); }
  }
  public class SelectionPattern { public static readonly AutomationPattern Pattern = new AutomationPattern("Selection"); }
  public class ExpandCollapsePattern {
    public static readonly AutomationPattern Pattern = new AutomationPattern("ExpandCollapse");
    AutomationElement e; public ExpandCollapsePattern(AutomationElement e) { this.e = e; }
    public void Expand() { } public void Collapse() { }
  }
  public class SelectionItemPattern {
    public static readonly AutomationPattern Pattern = new AutomationPattern("SelectionItem");
    AutomationElement e; public SelectionItemPattern(AutomationElement e) { this.e = e; }
    public void Select() {
      if (e.Name.StartsWith("More")) throw new InvalidOperationException("不該選 More..");
      e.Parent.Value = e.Name; Sim.Ev("select " + e.Parent.Act + "=" + e.Name);
    }
  }
  public class InvokePattern {
    public static readonly AutomationPattern Pattern = new AutomationPattern("Invoke");
    AutomationElement e; public InvokePattern(AutomationElement e) { this.e = e; }
    public void Invoke() { Sim.Invoke(e); }
  }
}

// 假的 Win32 視窗
public class SimWin {
  public long H; public int Pid = 10; public string Cls; public string Text; public bool Visible = true; public SimWin Parent; public List<SimWin> Kids = new List<SimWin>();
}

public class OA {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  public static bool EnumWindows(EnumProc cb, IntPtr l) { foreach (var w in Sim.Tops.ToArray()) if (!cb(new IntPtr(w.H), l)) break; return true; }
  static void Each(SimWin p, EnumProc cb, IntPtr l) { foreach (var k in p.Kids.ToArray()) { cb(new IntPtr(k.H), l); Each(k, cb, l); } }
  public static bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l) { SimWin w; if (Sim.W.TryGetValue((long)p, out w)) Each(w, cb, l); return true; }
  public static bool IsWindowVisible(IntPtr h) { SimWin w; return Sim.W.TryGetValue((long)h, out w) && w.Visible; }
  public static bool IsWindow(IntPtr h) { return Sim.W.ContainsKey((long)h); }
  public static int GetClassName(IntPtr h, StringBuilder s, int m) { SimWin w; if (Sim.W.TryGetValue((long)h, out w)) s.Append(w.Cls); return s.Length; }
  public static int GetWindowTextW(IntPtr h, StringBuilder s, int m) { SimWin w; if (Sim.W.TryGetValue((long)h, out w)) s.Append(w.Text); return s.Length; }
  public static bool PostMessage(IntPtr h, uint msg, IntPtr wp, IntPtr lp) { long v = (long)lp; Sim.LastX = (int)(v & 0xFFFF); Sim.LastY = (int)((v >> 16) & 0xFFFF); Sim.Post((long)h, msg); return true; }
  public static bool IsWindowEnabled(IntPtr h) { return true; }
  public static IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr wp, IntPtr lp, uint f, uint t, out IntPtr res) { res = IntPtr.Zero; return new IntPtr(1); }
  public static uint Pid(IntPtr h) { SimWin w; return Sim.W.TryGetValue((long)h, out w) ? (uint)w.Pid : 0; }
  public static IntPtr GetAncestor(IntPtr h, uint f) { SimWin w; if (!Sim.W.TryGetValue((long)h, out w)) return IntPtr.Zero; while (w.Parent != null) w = w.Parent; return new IntPtr(w.H); }
  // 假選單列在主視窗左上角，座標＝螢幕座標
  public static IntPtr Deepest(IntPtr top, int sx, int sy, out int cx, out int cy) { cx = sx; cy = sy; return (long)top == Sim.MainH && sy < 24 ? new IntPtr(Sim.MenuH) : top; }
  // 共用電腦：inuse＝一直有人在用；cancel＝倒數時按取消；comeback＝查完第一天後有人回來用
  public static uint LastInput() { return Sim.Scenario == "comeback" && Sim.Queries.Count >= 1 ? 2u : 1u; }
  public static long IdleMs() { return Sim.Scenario == "inuse" ? 5000 : 3600000; }
  public static int Countdown(int sec, string msg) { Sim.Ev("countdown " + sec); return Sim.Scenario == "cancel" ? 1 : 0; }
  public static object Uno() { return Sim.Scenario == "nouno" ? null : new FakeUnoSm(); }
  public static object ExcelWin(IntPtr h) { FakeXlApp a; if (!Sim.Xl.TryGetValue((long)h, out a) || a.Workbooks.Count == 0) return null; return new FakeXlWin { Application = a }; }
  public static IntPtr OpenInputDesktop(uint f, bool i, uint a) { return Sim.Locked ? IntPtr.Zero : new IntPtr(1); }
  public static bool CloseDesktop(IntPtr h) { return true; }
}

// 假 OpenOffice 自動化（ServiceManager → Desktop → 文件）：HIS 填過資料的文件都是「已修改」，不先標成未修改就關會問存檔
public class FakeUnoFrame { public string T; public string getTitle() { return T; } }
public class FakeUnoCtl { public FakeUnoFrame F; public FakeUnoFrame getFrame() { return F; } }
public class FakeUnoDoc {
  public SimWin W; public bool Mod = true;
  public string getURL() { return W.Text.StartsWith("無標題") ? "" : "file:///C:/me/" + W.Text; }
  public FakeUnoCtl getCurrentController() { return new FakeUnoCtl { F = new FakeUnoFrame { T = W.Text } }; }
  public void setModified(bool m) { if (getURL() != "") throw new InvalidOperationException("動了使用者自己的 Calc"); Mod = m; }
  public void close(bool d) { if (getURL() != "") throw new InvalidOperationException("關了使用者自己的 Calc"); if (Mod) { Sim.Ev("uno ask " + W.Text); Sim.Win("SALFRAME", "OpenOffice", null).Pid = 20; return; } Sim.Ev("uno close " + W.Text); Sim.Kill(W); }
}
public class FakeUnoEnum { public List<object> L = new List<object>(); int i; public bool hasMoreElements() { return i < L.Count; } public object nextElement() { return L[i++]; } }
public class FakeUnoComps { public FakeUnoEnum createEnumeration() { var e = new FakeUnoEnum(); foreach (var w in Sim.Tops.ToArray()) if (w.Cls == "SALFRAME" && w.Text.Contains(" - OpenOffice")) e.L.Add(new FakeUnoDoc { W = w }); return e; } }
public class FakeUnoDesk { public FakeUnoComps getComponents() { return new FakeUnoComps(); } }
public class FakeUnoSm { public object createInstance(string s) { if (s != "com.sun.star.frame.Desktop") throw new InvalidOperationException(s); return new FakeUnoDesk(); } }

// 假 Excel（只給 or-auto 讀活頁簿用）
public class FakeRows { public int Count; }
public class FakeRange { public object Value2; public FakeRows Rows = new FakeRows(); }
public class FakeWs { public string Name; public FakeRange UsedRange = new FakeRange(); }
public class FakeWb {
  public string Name; public List<FakeWs> Worksheets = new List<FakeWs>(); public FakeXlApp App;
  public void Close(bool save) { if (save) throw new InvalidOperationException("不能存檔"); Sim.Ev("xl close " + Name); App.Workbooks.Remove(this); }
}
public class FakeXlApp { public List<FakeWb> Workbooks = new List<FakeWb>(); }
public class FakeXlWin { public FakeXlApp Application; }
public static class Sim {
  public static Dictionary<long, FakeXlApp> Xl = new Dictionary<long, FakeXlApp>();
  public static FakeWb MakeWb(FakeXlApp app, string name, object[][] rows) {
    var wb = new FakeWb { Name = name, App = app }; var ws = new FakeWs { Name = "工作表1" };
    int rr = rows.Length, cc = 0; foreach (var x in rows) cc = Math.Max(cc, x.Length);
    var v = Array.CreateInstance(typeof(object), new[] { rr, cc }, new[] { 1, 1 });
    for (int i = 0; i < rr; i++) for (int j = 0; j < rows[i].Length; j++) v.SetValue(rows[i][j], i + 1, j + 1);
    ws.UsedRange.Value2 = v; ws.UsedRange.Rows.Count = rr; wb.Worksheets.Add(ws); app.Workbooks.Add(wb); return wb;
  }
  public static Dictionary<long, SimWin> W = new Dictionary<long, SimWin>();
  public static List<SimWin> Tops = new List<SimWin>();
  public static List<string> Events = new List<string>();
  public static List<string> Queries = new List<string>();
  public static string OutFile = "", Scenario = "ok";
  public static bool Locked = false; public static long MainH, MenuH; public static int LastX, LastY;
  public static System.Windows.Automation.AutomationElement Dept, Date, Doc, Mrn;
  static long next = 1000; static int calcN = 0; static DateTime fileTime = DateTime.Now.AddHours(-1);
  public static void Ev(string s) { Events.Add(s); }

  public static SimWin Win(string cls, string text, SimWin parent) {
    var w = new SimWin { H = next++, Cls = cls, Text = text, Parent = parent };
    W[w.H] = w; if (parent == null) Tops.Add(w); else parent.Kids.Add(w);
    return w;
  }
  public static void Kill(SimWin w) { foreach (var k in w.Kids.ToArray()) Kill(k); W.Remove(w.H); Tops.Remove(w); if (w.Parent != null) w.Parent.Kids.Remove(w); }

  public static void Setup(string outFile, string scenario) {
    OutFile = outFile; Scenario = scenario;
    Win("ThunderRT6FormDC", "ope1100 手術開單作業（舊版）", null).Pid = 40;   // 舊版 VB6 同時開著：不能抓錯
    var main = Win("WindowsForms10.Window.8.app.0.2360855_r3_ad1", scenario == "nomain" ? "記事本" : "ope1100 手術開單作業 2.0.42", null); MainH = main.H;
    MenuH = Win("WindowsForms10.Window.8.app.0.2360855_r3_ad1", "menuStrip1", main).H;
    Win("SALFRAME", "我自己的表.ods - OpenOffice Calc", null).Pid = 20;
    if (scenario == "xl") { var ux = Win("XLMAIN", "我的.xlsx - Excel", null); ux.Pid = 51; var ua = new FakeXlApp(); Xl[ux.H] = ua; MakeWb(ua, "我的.xlsx", new[] { new object[] { "不能碰" } }); }   // 使用者自己開的 Calc：不能碰
    var CT = typeof(System.Windows.Automation.ControlType);
    var root = new System.Windows.Automation.AutomationElement("ope1100", System.Windows.Automation.ControlType.Window, 0, 0, 1200, 800);
    System.Windows.Automation.AutomationElement.ByHwnd[main.H] = root;
    Func<string, double, double, System.Windows.Automation.AutomationElement> lab = (n, x, y) => root.Add(new System.Windows.Automation.AutomationElement(n, System.Windows.Automation.ControlType.Text, x, y, 60, 20));
    Func<string, System.Windows.Automation.ControlType, double, double, System.Windows.Automation.AutomationElement> box = (act, t, x, y) => { var e = root.Add(new System.Windows.Automation.AutomationElement("", t, x, y, 120, 22)); e.Act = act; return e; };
    lab("醫師科別", 10, 40); Dept = box("dept", System.Windows.Automation.ControlType.ComboBox, 75, 39); Dept.Value = "7530  泌尿外科";
    foreach (var s in new[] { "7500  外科", "7520  神經外科", "7530  泌尿外科", "7540  骨科" }) Dept.Add(new System.Windows.Automation.AutomationElement(s, System.Windows.Automation.ControlType.ListItem, 0, 0, 0, 0));
    lab("預定手術日", 220, 40); Date = box("date", System.Windows.Automation.ControlType.ComboBox, 285, 39);
    // 和真的 HIS 一樣：下拉只有今天起 8 天（民國 7 碼＋星期）和 More..
    var wk = "日一二三四五六";
    for (int i = 0; i < 8; i++) { var d = DateTime.Today.AddDays(i); var s = RocOf(d) + " (" + wk[(int)d.DayOfWeek] + ")"; if (i == 2) Date.Value = s; Date.Add(new System.Windows.Automation.AutomationElement(s, System.Windows.Automation.ControlType.ListItem, 0, 0, 0, 0)); }
    Date.Add(new System.Windows.Automation.AutomationElement("More..", System.Windows.Automation.ControlType.ListItem, 0, 0, 0, 0));
    lab("手術醫師", 430, 40); Doc = box("doc", System.Windows.Automation.ControlType.ComboBox, 495, 39);
    foreach (var s in new[] { "830805  黃冠華", "900603  假醫師甲", "A10827  假醫師乙" }) Doc.Add(new System.Windows.Automation.AutomationElement(s, System.Windows.Automation.ControlType.ListItem, 0, 0, 0, 0));
    lab("病歷號碼", 10, 80); Mrn = box("mrn", System.Windows.Automation.ControlType.Edit, 75, 79); if (scenario == "busy") Mrn.Value = "90000011";
    lab("手術單號：", 220, 80); box("ono", System.Windows.Automation.ControlType.Edit, 285, 79);
    lab("主", 10, 120); box("zhu", System.Windows.Automation.ControlType.Edit, 75, 119);
    // 主畫面上絕對不能按的按鈕（也放進去，確認程式不會去按）
    double bx = 10;
    foreach (var n in new[] { "確定", "禁食存檔", "清除", "升級緊急刀", "離開", "[Esc]清畫面" }) {
      var b = root.Add(new System.Windows.Automation.AutomationElement(n, System.Windows.Automation.ControlType.Button, bx, 700, 60, 24)); b.Act = "main:" + n; bx += 70;
      var bw = Win("WindowsForms10.BUTTON.app.0.2360855_r3_ad1", n, main); System.Windows.Automation.AutomationElement.ByHwnd[bw.H] = b;
    }
    double mxp = 0;
    foreach (var n in new[] { "科別查詢", "醫師查詢", "手術單查詢" }) { var m = root.Add(new System.Windows.Automation.AutomationElement(n, System.Windows.Automation.ControlType.MenuItem, mxp, 0, 80, 22)); m.Act = "menu:" + n; mxp += 90; }
  }

  public static string RocOf(DateTime d) { return string.Format("{0:000}{1:00}{2:00}", d.Year - 1911, d.Month, d.Day); }
  static string Roc(string v) { var t = v.Trim(); return t.Length >= 7 ? t.Substring(0, 7) : t; }

  static bool fromClick = false;
  public static void Invoke(System.Windows.Automation.AutomationElement e) {
    Ev("invoke " + e.Act);
    if (e.Act.StartsWith("menu:")) {
      if (!fromClick) throw new InvalidOperationException("選單不能用 UI 自動化 Invoke（會卡住 HIS）");
      fromClick = false;
      var menu = e.Act.Substring(5);
      if (menu != "科別查詢" && menu != "醫師查詢") throw new InvalidOperationException("按了不該按的選單 " + menu);
      Queries.Add(menu + "|" + Dept.Value.Trim().Split(' ')[0] + "|" + Roc(Date.Value) + "|" + Doc.Value.Trim().Split(' ')[0]);
      if (Scenario == "nodata") { var box = Win("#32770", "ope1100", null); Win("Static", "查無資料", box); Win("Button", "確定", box); return; }
      if (Scenario == "uiafail") Win("#32770", "別的程式", null).Pid = 31;   // 別的程式剛好跳出訊息框：不能當成查無資料
      var br = Win("WindowsForms10.Window.8.app.0.2360855_r3_ad1", "瀏覽", null);
      var bt = Win("WindowsForms10.BUTTON.app.0.2360855_r3_ad1", "轉檔", br);
      var be = new System.Windows.Automation.AutomationElement("轉檔", System.Windows.Automation.ControlType.Button, 0, 0, 60, 24); be.Act = "export";
      System.Windows.Automation.AutomationElement.ByHwnd[bt.H] = be;
      Win("WindowsForms10.BUTTON.app.0.2360855_r3_ad1", "離開", br);
      return;
    }
    if (e.Act == "export" && Scenario == "xl") {   // 這台電腦轉檔開 Excel、資料只在 Excel 裡（日期變序號、0830 變 830）
      Ev("export to excel book");
      var q = Queries[Queries.Count - 1].Split('|'); string d = q[2];
      var dt = d.Length == 7 ? new DateTime(int.Parse(d.Substring(0, 3)) + 1911, int.Parse(d.Substring(3, 2)), int.Parse(d.Substring(5, 2))) : DateTime.Today.AddDays(1);
      double oa = dt.ToOADate();
      FakeXlApp app = null; SimWin xw = null;
      foreach (var w in Tops) if (w.Cls == "XLMAIN" && w.Pid == 50) xw = w;
      if (xw == null) { xw = Win("XLMAIN", "Excel", null); xw.Pid = 50; app = new FakeXlApp(); Xl[xw.H] = app; } else app = Xl[xw.H];
      calcN++;
      var rows = new List<object[]> { new object[] { "泌尿科手術工作表" }, new object[] { "" }, new object[] { "" },
        new object[] { "病歷號", "姓名", "床號", "手術日", "時", "手術師", "刀別", "手術名稱" } };
      if (q[0] == "醫師查詢") rows.Add(new object[] { 90000021.0, "假病人", "10A", oa, 830.0, "黃冠華", "常規", "OP-H" });
      else { rows.Add(new object[] { 90000011.0, "假病人", "10A", oa, 830.0, "假醫師甲", "常規", "OP-A" }); rows.Add(new object[] { 90000012.0, "假病人", "10B", oa, "TF1", "假醫師甲", "已刪", "OP-B" }); }
      MakeWb(app, "活頁簿" + calcN, rows.ToArray());
      return;
    }
    if (e.Act == "export" && Scenario == "excel") { Ev("export to excel"); Win("XLMAIN", "活頁簿1 - Excel", null).Pid = 50; return; }   // 這台電腦轉檔開 Excel、沒有匯出檔
    if (e.Act == "export" && (Scenario == "uiafail" || Scenario == "deadbtn")) { Ev("export ignored"); Win("Chrome_WidgetWin_1", "", null).Pid = 30; Win("Xaml_WindowedPopupClass", "快顯主機", null).Pid = 32; return; }   // 別的程式剛好跳出視窗：不能當成反應   // UI 自動化按了沒反應
    if (e.Act == "export") {
      // 假刀表（新版格式），病歷號是假的 8 碼
      var q = Queries[Queries.Count - 1].Split('|');
      string d = q[2];
      string mdY = d.Length == 7 ? string.Format("{0}/{1}/{2}", d.Substring(3, 2), d.Substring(5, 2), int.Parse(d.Substring(0, 3)) + 1911) : "";
      var sb = new StringBuilder();
      sb.Append("病歷號\t姓名\t床號\t手術日\t時\t手術師\t刀別\t手術名稱\r\n");
      if (q[0] == "醫師查詢") {
        sb.Append("90000021\t假病人\t10A\t" + mdY + "\t0830\t黃冠華\t常規\tOP-H\r\n");
      } else {
        sb.Append("90000011\t假病人\t10A\t" + mdY + "\t0830\t假醫師甲\t常規\tOP-A\r\n");
        sb.Append("90000012\t假病人\t10B\t" + mdY + "\tTF1\t假醫師甲\t已刪\tOP-B\r\n");
        sb.Append("90000013\t假病人\t10C\t" + mdY + "\t小夜\t假醫師乙\t一般急刀\tOP-C\r\n");
      }
      File.WriteAllText(OutFile, sb.ToString(), new UTF8Encoding(false));
      fileTime = fileTime.AddMinutes(1); File.SetLastWriteTime(OutFile, fileTime);
      calcN++;
      Win("SALFRAME", "無標題 " + calcN + " - OpenOffice Calc", null).Pid = 20;
      var box = Win("#32770", "ope1100", null);
      Win("Static", "Have write the file to your computer the path is : C:\\cm\\bin\\手術工作表.ods", box);
      var ok = Win("Button", "確定", box);
      var oke = new System.Windows.Automation.AutomationElement("確定", System.Windows.Automation.ControlType.Button, 0, 0, 60, 24); oke.Act = "donebox:確定";
      System.Windows.Automation.AutomationElement.ByHwnd[ok.H] = oke;
      return;
    }
    if (e.Act == "donebox:確定") { foreach (var w in Tops.ToArray()) if (w.Cls == "#32770") Kill(w); return; }
    throw new InvalidOperationException("按了不該按的東西 " + e.Act);
  }

  public static void Post(long h, uint msg) {
    SimWin w; if (!W.TryGetValue(h, out w)) return;
    if (h == MenuH) {   // 滑鼠訊息送到選單列：移到、按下、放開在同一個選單上才算點
      if (msg == 0x0200 || msg == 0x0201) { Ev("menu msg " + msg); return; }
      if (msg == 0x0202) {
        foreach (var k in System.Windows.Automation.AutomationElement.ByHwnd[MainH].Kids)
          if (k.Type == System.Windows.Automation.ControlType.MenuItem && Sim.LastX >= k.R.X && Sim.LastX < k.R.Right && Sim.LastY >= k.R.Y && Sim.LastY < k.R.Y + k.R.Height) { Ev("click menu " + k.Name); fromClick = true; Invoke(k); return; }
        throw new InvalidOperationException("點到選單列空白處");
      }
    }
    if (msg == 0x00F5) {   // BM_CLICK
      var top = w; while (top.Parent != null) top = top.Parent;
      Ev("click " + top.Cls + ":" + top.Text + "/" + w.Text);
      if (top.Cls == "#32770" && w.Text == "確定") { Kill(top); return; }
      if (top.Text == "瀏覽" && w.Text == "轉檔" && Scenario == "deadbtn") { Ev("bmclick ignored"); return; }
      if (top.Text == "瀏覽" && w.Text == "轉檔") { var sc = Scenario; Scenario = "ok"; Invoke(System.Windows.Automation.AutomationElement.ByHwnd[w.H]); Scenario = sc; return; }
      throw new InvalidOperationException("按了不該按的鈕 " + w.Text);
    }
    if (msg == 0x0010) {   // WM_CLOSE
      Ev("close " + w.Cls + ":" + w.Text);
      if (w.Cls == "SALFRAME" && !w.Text.StartsWith("無標題")) throw new InvalidOperationException("關了使用者自己的 Calc");
      if (w.Cls == "SALFRAME") { Win("SALFRAME", "OpenOffice", null).Pid = 20; return; }   // 填過資料的 Calc 用 WM_CLOSE 關會問要不要存檔
      Kill(w); return;
    }
    throw new InvalidOperationException("未預期的訊息 " + msg);
  }
}
