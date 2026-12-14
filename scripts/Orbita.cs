using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

static class Orbita
{
    const string Url = "http://127.0.0.1:8000/entrar/?next=/app/%3Fabrir%3D1";

    static bool Disponivel()
    {
        try
        {
            var pedido = (HttpWebRequest)WebRequest.Create(Url);
            pedido.Timeout = 700;
            using (var resposta = pedido.GetResponse())
            using (var leitor = new StreamReader(resposta.GetResponseStream()))
                return leitor.ReadToEnd().Contains("Entrar no \u00d3rbita");
        }
        catch (WebException) { return false; }
    }

    [STAThread]
    static void Main()
    {
        bool primeira;
        using (var trava = new Mutex(true, "Orbita.Iniciar.Local", out primeira))
        {
            if (!primeira) return;
            try
            {
                if (!Disponivel())
                {
                    var pasta = AppDomain.CurrentDomain.BaseDirectory;
                    var python = Path.Combine(pasta, @".venv\Scripts\python.exe");
                    if (!File.Exists(python)) throw new IOException("Ambiente Python indisponível na pasta do projeto.");
                    var inicio = new ProcessStartInfo(python, "-m uvicorn orbita.asgi:application --host 127.0.0.1 --port 8000");
                    inicio.WorkingDirectory = pasta;
                    inicio.UseShellExecute = false;
                    inicio.CreateNoWindow = true;
                    using (var servidor = Process.Start(inicio))
                    {
                        var prazo = DateTime.UtcNow.AddSeconds(18);
                        while (!Disponivel())
                        {
                            if (servidor.HasExited || DateTime.UtcNow >= prazo)
                                throw new IOException("O servidor local não iniciou. Verifique a porta 8000.");
                            Thread.Sleep(250);
                        }
                    }
                }
                Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true });
            }
            catch (Exception erro)
            {
                MessageBox.Show(erro.Message, "Órbita", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }
}
