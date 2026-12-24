using System.Net;
using System.Text.Json;
using LibreHardwareMonitor.Hardware;
using LibreHardwareMonitor.Hardware.Storage;

Directory.SetCurrentDirectory(AppContext.BaseDirectory);
var pc = new Computer {
    IsCpuEnabled = true, IsGpuEnabled = true, IsMemoryEnabled = true,
    IsNetworkEnabled = true, IsStorageEnabled = true
};
var gate = new object();
var systemDrive = Environment.SystemDirectory[..1];
long last = -10000;
string json = "";
bool opened = false;

string Sample()
{
    lock (gate)
    {
        if (!opened)
        {
            pc.Open();
            opened = true;
        }
        var now = Environment.TickCount64;
        if (now-last < 150) return json;
        var values = new Dictionary<string,double>();
        var devices = pc.Hardware;
        var cpu = devices.FirstOrDefault(h => h.HardwareType == HardwareType.Cpu);
        var gpu = devices.FirstOrDefault(h => h.HardwareType is HardwareType.GpuNvidia or HardwareType.GpuAmd)
            ?? devices.FirstOrDefault(h => h.HardwareType == HardwareType.GpuIntel);
        foreach (var device in devices)
        {
            try
            {
                device.Update();
                if (device == cpu)
                {
                    Add("cpu",SensorType.Load,"CPU Total");
                    Add("cpuTemp",SensorType.Temperature,"CPU Package");
                    if (now-last < 4000) Add("cpuPower",SensorType.Power,"CPU Package");
                }
                else if (device == gpu)
                {
                    Add("gpu",SensorType.Load,"GPU Core");
                    Add("gpuTemp",SensorType.Temperature,"GPU Core");
                    Add("gpuPower",SensorType.Power,"GPU Package");
                    Add("vram",SensorType.SmallData,"GPU Memory Used",1024);
                    Add("vramTotal",SensorType.SmallData,"GPU Memory Total",1024);
                }
                else if (device.HardwareType == HardwareType.Memory && device.Identifier.ToString() == "/ram")
                {
                    Add("ram",SensorType.Data,"Memory Used");
                    Add("available",SensorType.Data,"Memory Available");
                    if (values.Remove("available",out var free) && values.TryGetValue("ram",out var used))
                        values["ramTotal"] = free+used;
                }
                else if (device.HardwareType == HardwareType.Network && now-last < 4000)
                {
                    Add("up",SensorType.Throughput,"Upload Speed",1e6);
                    Add("down",SensorType.Throughput,"Download Speed",1e6);
                }
                else if (device is StorageDevice disk && disk.Storage.IsNVMe &&
                    disk.Storage.Partitions.Any(p => string.Equals(p.DriveLetter?.ToString().TrimEnd(':','\\'),
                        systemDrive,StringComparison.OrdinalIgnoreCase)))
                {
                    Add("ssdTemp",SensorType.Temperature,"Composite Temperature");
                }
                void Add(string key, SensorType type, string name, double divisor = 1)
                {
                    var sensor = device.Sensors.FirstOrDefault(s => s.SensorType == type && s.Name == name);
                    if (sensor?.Value is not float value || !float.IsFinite(value) || value < 0) return;
                    if (type == SensorType.Power && value == 0 || key=="ssdTemp" && value==0) return;
                    values[key] = values.GetValueOrDefault(key)+value/divisor;
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"{device.HardwareType}: {ex.GetType().Name}");
            }
        }
        last = now;
        json = JsonSerializer.Serialize(new {timestamp=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),values});
        return json;
    }
}

try
{
    if (args.Contains("--probe"))
    {
        // A hidden WinExe can have redirected stdout without a console code page.
        using var output = new StreamWriter(Console.OpenStandardOutput(), new System.Text.UTF8Encoding(false)) { AutoFlush = true };
        output.WriteLine(Sample());
        await Task.Delay(1100);
        output.WriteLine(Sample());
        return;
    }

    // One local read endpoint. No remote settings, static files or sensor controls.
    var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions {
        ContentRootPath = AppContext.BaseDirectory
    });
    builder.Services.AddWindowsService(options => options.ServiceName = "AntDeskOrbitMonitor");
    builder.Configuration.Sources.Clear();
    builder.Logging.ClearProviders();
    builder.WebHost.ConfigureKestrel(options => {
        options.AddServerHeader = false;
        options.Limits.MaxRequestBodySize = 0;
        options.Limits.MaxConcurrentConnections = 32;
        options.Listen(IPAddress.Loopback,48127);
    });
    var app = builder.Build();
    app.MapGet("/health", () => Results.Text("Orbit.Monitor/1"));
    app.MapGet("/v1/snapshot",(HttpContext ctx) => {
        if (ctx.Request.Host.Host != "127.0.0.1") return Results.BadRequest();
        var origin = ctx.Request.Headers.Origin.ToString();
        if (origin.Length > 0)
        {
            // Wallpaper Engine uses opaque or file origins. Restrict HTTP previews to exact loopback origins.
            if (origin != "null" && origin != "file://" &&
                !(Uri.TryCreate(origin,UriKind.Absolute,out var uri) && uri.Scheme == "http" &&
                  (uri.Host is "127.0.0.1" or "localhost") && origin == uri.GetLeftPart(UriPartial.Authority))) return Results.StatusCode(403);
            ctx.Response.Headers.AccessControlAllowOrigin = origin;
        }
        ctx.Response.Headers.CacheControl = "no-store";
        return Results.Text(Sample(),"application/json");
    });
    await app.RunAsync();
}
finally
{
    if (opened) pc.Close();
}
