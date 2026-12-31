// Імітує iRacing: shared memory + event з тією ж розкладкою, що irsdk_defines.h.
// Фаза A: два затики потоку, 120 мс на початку і 700 мс у кінці (iRacing живий). 60 машин, траса 6.93 км, суперник ліворуч на +1.411 м, його модель з'являється на 2-й секунді,
//         гравець перетинає старт/фініш. Session string оновлюється щосекунди.
// Пауза:  iRacing «закрито».
// Фаза B: інша машина (інші індекси й розмір буфера), 3.20 км, суперник праворуч
//         на -2.35 м, моделі немає в таблиці, ім'я пілота ламає YAML.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO.MemoryMappedFiles;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class FakeSim
{
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);

    const int Cars = 72, SessionOffset = 200000, SessionLen = 1 << 20, BufOffset = 1300000, BufStride = 200000, MemSize = 2 << 20;
    class Var { public string Name; public int Type, Count, Offset; }

    MemoryMappedViewAccessor mem;
    EventWaitHandle ev;
    int sessionUpdate, bufLen;
    List<Var> vars;

    static int Size(int type) { return type == 1 ? 1 : type == 5 ? 8 : 4; }

    void PutString(long at, string text, int max)
    {
        byte[] b = new byte[max];
        byte[] t = Encoding.UTF8.GetBytes(text);
        Array.Copy(t, b, Math.Min(t.Length, max - 1));
        mem.WriteArray(at, b, 0, max);
    }

    void Layout(bool second)
    {
        vars = new List<Var>();
        Action<string, int, int> add = (n, t, c) => vars.Add(new Var { Name = n, Type = t, Count = c });
        for (int i = 0; i < (second ? 180 : 300); i++) add("Filler" + i, 4, 1);
        for (int i = 0; i < 25; i++) add("CarIdxFiller" + i, 4, Cars);
        string[] order = second
            ? new[] { "CarIdxOnPitRoad", "IsOnTrack", "SessionNum", "CarIdxTrackSurface", "PlayerCarIdx", "CarLeftRight", "CamCarIdx", "CarIdxLapDistPct" }
            : new[] { "SessionNum", "CarLeftRight", "PlayerCarIdx", "CamCarIdx", "CarIdxLapDistPct", "CarIdxTrackSurface", "CarIdxOnPitRoad", "IsOnTrack" };
        foreach (string n in order)
        {
            bool arr = n.StartsWith("CarIdx");
            add(n, n == "CarIdxLapDistPct" ? 4 : n == "CarIdxOnPitRoad" || n == "IsOnTrack" ? 1 : 2, arr ? Cars : 1);
        }
        for (int i = 0; i < 30; i++) add("Tail" + i, 5, 1);
        int off = 0;
        foreach (Var v in vars) { off = (off + 15) / 16 * 16; v.Offset = off; off += Size(v.Type) * v.Count; }
        bufLen = off;
        for (int i = 0; i < vars.Count; i++)
        {
            long at = 112 + i * 144L;
            mem.Write(at, vars[i].Type); mem.Write(at + 4, vars[i].Offset); mem.Write(at + 8, vars[i].Count); mem.Write(at + 12, 0);
            PutString(at + 16, vars[i].Name, 32); PutString(at + 48, "description", 64); PutString(at + 112, "", 32);
        }
    }

    // Гравець (3) і суперник (5) — різні моделі; порожній rival = пілот щойно зайшов, моделі ще немає.
    void Session(string km, string badName, string rival)
    {
        StringBuilder s = new StringBuilder("---\nWeekendInfo:\n TrackName: fake\n TrackLength: " + km + " km\nSessionInfo:\n Sessions:\n");
        for (int k = 0; k < 3; k++)
        {
            s.Append(" - SessionNum: " + k + "\n   SessionType: Race\n   ResultsPositions:\n");
            for (int i = 0; i < 60; i++)
            {
                s.Append("   - Position: " + i + "\n     CarIdx: " + i + "\n");
                for (int j = 0; j < 13; j++) s.Append("     Result" + j + ": 121." + j + "\n");
            }
        }
        s.Append("DriverInfo:\n DriverCarIdx: 3\n PaceCarIdx: 0\n Drivers:\n");
        for (int i = 0; i < 60; i++)
        {
            s.Append(" - CarIdx: " + i + "\n   UserName: " + (i == 7 ? badName : "Driver " + i) + "\n   CarPath: " + (i == 3 ? "mx5 mx52016" : i == 5 ? rival : i % 2 == 0 ? "bmwm4gt3" : "not in the table") + "\n   CarIsPaceCar: " + (i == 0 ? 1 : 0) + "\n");
            for (int j = 0; j < 42; j++) s.Append("   Field" + j + ": some value " + j + "\n");
        }
        PutString(SessionOffset, s.ToString(), SessionLen);
        mem.Write(12, ++sessionUpdate);
    }

    void Phase(bool second, double seconds, double trackM, double deltaM, int leftRight, string badName, string rival, string lateRival)
    {
        string km = (trackM / 1000).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
        Layout(second);
        mem.Write(0, 2); mem.Write(8, 60); mem.Write(16, SessionLen); mem.Write(20, SessionOffset);
        mem.Write(24, vars.Count); mem.Write(28, 112); mem.Write(32, 3); mem.Write(36, bufLen);
        for (int b = 0; b < 3; b++) { mem.Write(48 + b * 16, 0); mem.Write(52 + b * 16, BufOffset + b * BufStride); }
        Session(km, badName, rival);
        mem.Write(4, 1);

        Dictionary<string, Var> by = new Dictionary<string, Var>();
        foreach (Var v in vars) by[v.Name] = v;
        Stopwatch sw = Stopwatch.StartNew();
        for (int tick = 1; sw.Elapsed.TotalSeconds < seconds; tick++)
        {
            while (sw.Elapsed.TotalMilliseconds < tick * 1000.0 / 60) Thread.Sleep(1);
            if (!second && tick == 60) Thread.Sleep(120);
            if (!second && tick == 460) Thread.Sleep(700);
            if (tick % 60 == 0) Session(km, badName, tick < 120 ? rival : lateRival);
            int buf = tick % 3;
            long at = BufOffset + buf * BufStride;
            double me = (0.9995 + 60.0 * tick / 60 / trackM) % 1.0;
            for (int c = 0; c < Cars; c++)
            {
                bool inWorld = c < 60;
                double pct = c == 3 ? me : c == 5 ? (me + deltaM / trackM + 1) % 1.0 : (me + 0.1 + c * 0.01) % 1.0;
                mem.Write(at + by["CarIdxLapDistPct"].Offset + c * 4, inWorld ? (float)pct : -1f);
                mem.Write(at + by["CarIdxTrackSurface"].Offset + c * 4, inWorld ? 3 : -1);
                mem.Write(at + by["CarIdxOnPitRoad"].Offset + c, (byte)0);
            }
            mem.Write(at + by["IsOnTrack"].Offset, (byte)1);
            mem.Write(at + by["PlayerCarIdx"].Offset, 3);
            mem.Write(at + by["CamCarIdx"].Offset, 3);
            mem.Write(at + by["SessionNum"].Offset, 0);
            mem.Write(at + by["CarLeftRight"].Offset, leftRight);
            Thread.MemoryBarrier();
            mem.Write(48 + buf * 16, tick);
            ev.Set();
        }
        mem.Write(4, 0);
    }

    // stuckEvent: сигнал ніколи не скидається, тож очікування в native не працює.
    public static void Run(bool stuckEvent)
    {
        timeBeginPeriod(1);
        FakeSim sim = new FakeSim();
        using (MemoryMappedFile f = MemoryMappedFile.CreateNew("Local\\IRSDKMemMapFileName", MemSize))
        using (sim.mem = f.CreateViewAccessor())
        using (sim.ev = new EventWaitHandle(stuckEvent, stuckEvent ? EventResetMode.ManualReset : EventResetMode.AutoReset, "Local\\IRSDKDataValidEvent"))
        {
            Console.WriteLine("ready");
            sim.Phase(false, 9, 6930, 1.411, 2, "Driver 7", "", "bmwm4gt3");
            Thread.Sleep(1000);
            sim.Phase(true, 3, 3200, -2.35, 3, "\"Bad\" name: @x {", "not in the table", "not in the table");
            Thread.Sleep(500);
        }
    }
}
