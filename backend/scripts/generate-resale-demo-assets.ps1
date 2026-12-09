param([string]$OutputDirectory = (Join-Path $PSScriptRoot 'assets\resale-demo'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$source = @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;

public static class S6ProductArt {
  static void Round(Graphics g, Brush b, int x, int y, int w, int h, int radius) {
    using (var p = new GraphicsPath()) {
      p.AddArc(x,y,radius,radius,180,90); p.AddArc(x+w-radius,y,radius,radius,270,90);
      p.AddArc(x+w-radius,y+h-radius,radius,radius,0,90); p.AddArc(x,y+h-radius,radius,radius,90,90);
      p.CloseFigure(); g.FillPath(b,p);
    }
  }
  static void Line(Graphics g, Pen p, int x1,int y1,int x2,int y2) { g.DrawLine(p,x1,y1,x2,y2); }
  static void Device(Graphics g, string key, int variant, Color accent) {
    using (var ink = new SolidBrush(Color.FromArgb(27,39,53)))
    using (var white = new SolidBrush(Color.FromArgb(246,248,250)))
    using (var accentBrush = new SolidBrush(accent))
    using (var soft = new SolidBrush(Color.FromArgb(219,227,234)))
    using (var darkPen = new Pen(Color.FromArgb(27,39,53), 8))
    using (var lightPen = new Pen(Color.FromArgb(239,243,246), 5)) {
      int shift = variant == 1 ? 25 : variant == 2 ? -18 : 0;
      string k=key;
      if (k.Contains("iphone") || k.Contains("galaxy")) {
        Round(g,ink,244+shift,65,154,250,28); Round(g,accentBrush,254+shift,76,134,228,22);
        using(var screen=new LinearGradientBrush(new Rectangle(254+shift,76,134,228),Color.FromArgb(63,122,164),Color.FromArgb(222,185,143),45f)) Round(g,screen,254+shift,76,134,228,22);
        Round(g,ink,298+shift,83,45,9,8); g.FillEllipse(ink,306+shift,288,26,26);
        g.FillEllipse(soft,268+shift,95,13,13); g.FillEllipse(ink,289+shift,95,13,13);
      } else if(k.Contains("thinkpad") || k.Contains("monitor") || k.Contains("keyboard")) {
        if(k.Contains("thinkpad")) {
          Round(g,ink,147+shift,72,345,220,18); Round(g,accentBrush,162+shift,88,315,188,10);
          using(var screen=new LinearGradientBrush(new Rectangle(162+shift,88,315,188),Color.FromArgb(61,96,125),Color.FromArgb(157,188,201),50f)) Round(g,screen,162+shift,88,315,188,10);
          Point[] basePts={new Point(115+shift,300),new Point(525+shift,300),new Point(570+shift,333),new Point(82+shift,333)}; g.FillPolygon(soft,basePts); Line(g,lightPen,145+shift,309,497+shift,309);
          g.FillEllipse(accentBrush,311+shift,189,12,12);
        } else if(k.Contains("keyboard")) {
          Round(g,ink,82+shift,140,475,158,28); for(int row=0;row<4;row++) for(int col=0;col<14;col++) Round(g,row==3&&col>9?accentBrush:soft,103+shift+col*31,158+row*30,23,20,5);
          Round(g,ink,235+shift,278,165,7,4);
        } else {
          Round(g,ink,150+shift,60,342,224,18); using(var screen=new LinearGradientBrush(new Rectangle(164+shift,74,314,195),Color.FromArgb(61,112,148),Color.FromArgb(224,185,143),35f)) Round(g,screen,164+shift,74,314,195,10);
          Line(g,darkPen,320+shift,286,320+shift,328); Line(g,darkPen,246+shift,330,394+shift,330);
        }
      } else if(k.Contains("headphones")) {
        using(var p=new Pen(ink,22)){p.StartCap=LineCap.Round;p.EndCap=LineCap.Round;g.DrawArc(p,185+shift,60,270,245,180,180);}
        Round(g,accentBrush,165+shift,175,82,142,26); Round(g,ink,181+shift,187,48,116,18);
        Round(g,accentBrush,394+shift,175,82,142,26); Round(g,ink,411+shift,187,48,116,18);
        Line(g,lightPen,198+shift,214,198+shift,277); Line(g,lightPen,435+shift,214,435+shift,277);
      } else if(k.Contains("canon")) {
        Round(g,accentBrush,148+shift,145,340,186,34); Round(g,ink,170+shift,122,105,52,18); g.FillEllipse(ink,246+shift,151,174,174); g.FillEllipse(soft,261+shift,166,144,144); g.FillEllipse(accentBrush,280+shift,185,106,106); g.FillEllipse(ink,302+shift,207,62,62); g.FillEllipse(soft,319+shift,217,20,20); g.FillEllipse(ink,437+shift,162,25,25);
      } else if(k.Contains("tv") || k.Contains("lg-24")) {
        Round(g,ink,82+shift,50,480,280,17); using(var screen=new LinearGradientBrush(new Rectangle(99+shift,67,446,245),Color.FromArgb(55,109,142),Color.FromArgb(232,183,130),30f)) Round(g,screen,99+shift,67,446,245,10);
        using(var sun=new SolidBrush(Color.FromArgb(235,244,218))) g.FillEllipse(sun,365+shift,105,88,88);
        using(var hill=new SolidBrush(Color.FromArgb(66,117,120))) { Point[] pts={new Point(99+shift,280),new Point(228+shift,175),new Point(330+shift,275),new Point(420+shift,194),new Point(545+shift,282),new Point(545+shift,312),new Point(99+shift,312)};g.FillPolygon(hill,pts); }
        Line(g,darkPen,258+shift,334,221+shift,362); Line(g,darkPen,385+shift,334,423+shift,362);
      } else if(k.Contains("playstation")) {
        Point[] shell={new Point(230+shift,54),new Point(385+shift,72),new Point(442+shift,328),new Point(267+shift,352),new Point(216+shift,245)}; g.FillPolygon(white,shell); Line(g,darkPen,310+shift,90,334+shift,305); Round(g,ink,132+shift,326,354,54,24); Round(g,soft,163+shift,335,294,34,16); g.FillEllipse(accentBrush,291+shift,345,23,12);
      } else if(k.Contains("bicycle")) {
        using(var p=new Pen(ink,9)){g.DrawEllipse(p,90+shift,175,165,165);g.DrawEllipse(p,394+shift,175,165,165);}
        using(var p=new Pen(accent,13)){p.LineJoin=LineJoin.Round;Line(g,p,171+shift,257,284+shift,183);Line(g,p,284+shift,183,333+shift,258);Line(g,p,333+shift,258,171+shift,257);Line(g,p,284+shift,183,416+shift,257);Line(g,p,333+shift,258,416+shift,257);}
        Line(g,darkPen,253+shift,169,310+shift,169); Line(g,darkPen,143+shift,239,131+shift,229); g.FillEllipse(accentBrush,274+shift,248,25,25);
      } else if(k.Contains("table")) {
        Round(g,accentBrush,98+shift,139,445,71,12); using(var p=new Pen(Color.FromArgb(140,82,46),5)){for(int i=0;i<8;i++)Line(g,p,118+shift+i*56,151,118+shift+i*56,197);}
        using(var p=new Pen(Color.FromArgb(114,75,48),15)){Line(g,p,140+shift,205,128+shift,354);Line(g,p,500+shift,205,513+shift,354);Line(g,p,205+shift,208,211+shift,350);Line(g,p,441+shift,208,434+shift,350);}
        Round(g,soft,271+shift,220,113,49,7);
      } else if(k.Contains("speaker")) {
        Round(g,ink,165+shift,90,310,245,72); Round(g,accentBrush,178+shift,104,284,217,63); using(var p=new Pen(Color.FromArgb(240,240,236),4)){for(int y=133;y<287;y+=9)Line(g,p,196+shift,y,443+shift,y);}
        g.FillEllipse(ink,254+shift,160,128,128); g.FillEllipse(soft,269+shift,175,98,98); g.FillEllipse(ink,293+shift,199,50,50); g.FillEllipse(accentBrush,307+shift,213,22,22);
      } else if(k.Contains("watch")) {
        Round(g,accentBrush,258+shift,45,123,324,35); Round(g,ink,217+shift,116,208,184,42); Round(g,soft,233+shift,132,176,152,31); Round(g,ink,245+shift,144,152,128,26);
        using(var hand=new Pen(accent,7)){Line(g,hand,321+shift,205,321+shift,165);Line(g,hand,321+shift,205,351+shift,222);} g.FillEllipse(accentBrush,310+shift,194,22,22);
      } else if(k.Contains("guitar")) {
        g.FillEllipse(accentBrush,168+shift,178,217,190); g.FillEllipse(accentBrush,276+shift,205,183,159); Round(g,ink,336+shift,54,58,204,15); Round(g,soft,333+shift,50,65,35,10);
        g.FillEllipse(ink,264+shift,239,36,36); using(var p=new Pen(Color.FromArgb(246,229,198),2)){for(int i=0;i<6;i++)Line(g,p,344+shift+i*7,70,337+shift+i*7,337);}
      } else if(k.Contains("chair")) {
        Round(g,accentBrush,223+shift,67,196,166,32); Round(g,ink,205+shift,220,232,76,25); Line(g,darkPen,321+shift,292,321+shift,342); Line(g,darkPen,320+shift,340,220+shift,371); Line(g,darkPen,320+shift,340,420+shift,371); Line(g,darkPen,320+shift,340,320+shift,385); Line(g,darkPen,320+shift,340,252+shift,345);
      } else { Round(g,accentBrush,170,80,300,260,38); }
    }
  }
  public static void Create(string output, string key, string title, int variant) {
    Directory.CreateDirectory(Path.GetDirectoryName(output));
    using(var bitmap=new Bitmap(640,420,PixelFormat.Format32bppArgb))
    using(var g=Graphics.FromImage(bitmap)) {
      g.SmoothingMode=SmoothingMode.AntiAlias; g.TextRenderingHint=TextRenderingHint.ClearTypeGridFit;
      using(var bg=new LinearGradientBrush(new Rectangle(0,0,640,420),Color.FromArgb(249,250,251),Color.FromArgb(220,229,237),72f)) g.FillRectangle(bg,0,0,640,420);
      using(var shadow=new SolidBrush(Color.FromArgb(35,40,50,60)))g.FillEllipse(shadow,90,325,460,38);
      string[] accents={"#f4a261","#5d8294","#ad7a54"}; Color accent=ColorTranslator.FromHtml(accents[variant]);
      Device(g,key,variant,accent);
      using(var panel=new SolidBrush(Color.FromArgb(226,255,255,255)))Round(g,panel,22,18,226,57,15);
      using(var font=new Font("Segoe UI",13,FontStyle.Bold,GraphicsUnit.Point))using(var ink=new SolidBrush(Color.FromArgb(24,39,54)))g.DrawString(title.Length>29?title.Substring(0,27)+"…":title,font,ink,new RectangleF(36,26,200,38));
      using(var font=new Font("Segoe UI",9,FontStyle.Regular,GraphicsUnit.Point))using(var ink=new SolidBrush(Color.FromArgb(91,105,119)))g.DrawString("SYNTHETIC DEMO - PRODUCT ILLUSTRATION",font,ink,318,385);
      bitmap.Save(output,ImageFormat.Png);
    }
  }
}
'@
Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing
$products = @(
  @{Key='apple-iphone-13';Title='Apple iPhone 13'}, @{Key='lenovo-thinkpad-t480';Title='Lenovo ThinkPad T480'},
  @{Key='sony-wh1000xm4';Title='Sony WH-1000XM4'}, @{Key='canon-eos-1500d';Title='Canon EOS 1500D'},
  @{Key='samsung-43-smart-tv';Title='Samsung 43-inch Smart TV'}, @{Key='sony-playstation-5';Title='Sony PlayStation 5'},
  @{Key='mountain-bicycle';Title='Mountain Bicycle'}, @{Key='wooden-study-table';Title='Wooden Study Table'},
  @{Key='jbl-flip-speaker';Title='JBL Flip Speaker'}, @{Key='apple-watch-series-7';Title='Apple Watch Series 7'},
  @{Key='logitech-wireless-keyboard';Title='Logitech Wireless Keyboard'}, @{Key='lg-24-monitor';Title='LG 24-inch Monitor'},
  @{Key='samsung-galaxy-s22';Title='Samsung Galaxy S22'}, @{Key='acoustic-guitar';Title='Acoustic Guitar'},
  @{Key='office-study-chair';Title='Office Study Chair'}
)
foreach ($product in $products) {
  for ($view = 0; $view -lt 3; $view++) {
    $output = Join-Path $OutputDirectory ("{0}-{1}.png" -f $product.Key, ($view + 1))
    [S6ProductArt]::Create($output, $product.Key, $product.Title, $view)
  }
}
Write-Output "Generated 45 original synthetic product illustrations in $OutputDirectory"
