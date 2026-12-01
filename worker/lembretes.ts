// Lembrete de Pix não pago.
// A Cakto avisa "pix_gerado" → guardamos o pedido aqui → 60 min depois, se não chegou
// "purchase_approved" do mesmo pedido (ou do mesmo e-mail), mandamos UM e-mail com o link.
// Guarda só o necessário (id, e-mail, primeiro nome, link) e apaga logo depois de usar.
import { DurableObject } from "cloudflare:workers";

export interface EnvLembretes {
  RESEND_API_KEY?: string;
  LEMBRETE_REMETENTE?: string; // ex.: "Depois da Ceia <contato@depoisdaceia.com.br>"
  LEMBRETE_MINUTOS?: string; // padrão 60
  CHECKOUT_URL?: string;
  CONTATO?: string;
}

type Pedido = { id: string; email: string; nome: string; link: string };

const MAX_POR_ALARME = 20;

export class Lembretes extends DurableObject<EnvLembretes> {
  private sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: EnvLembretes) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pix (
      id TEXT PRIMARY KEY, email TEXT NOT NULL, nome TEXT, link TEXT, vence INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS enviados (email TEXT PRIMARY KEY, quando INTEGER NOT NULL)`);
  }

  private minutos(): number {
    const m = Number(this.env.LEMBRETE_MINUTOS);
    return Number.isFinite(m) && m >= 1 && m <= 1440 ? m : 60;
  }

  async agendar(p: Pedido): Promise<string> {
    const vence = Date.now() + this.minutos() * 60_000;
    this.sql.exec(
      `INSERT INTO pix (id, email, nome, link, vence) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET email = excluded.email, nome = excluded.nome, link = excluded.link`,
      p.id, p.email, p.nome, p.link, vence,
    );
    const atual = await this.ctx.storage.getAlarm();
    if (atual === null || atual > vence) await this.ctx.storage.setAlarm(vence);
    return "agendado";
  }

  async cancelar(id: string, email: string): Promise<string> {
    const r = this.sql.exec(`DELETE FROM pix WHERE id = ? OR email = ?`, id, email);
    return `cancelado ${r.rowsWritten}`;
  }

  async alarm(): Promise<void> {
    const agora = Date.now();
    // limpa a lista de "já avisados" depois de 3 dias
    this.sql.exec(`DELETE FROM enviados WHERE quando < ?`, agora - 3 * 864e5);
    const vencidos = this.sql
      .exec<{ id: string; email: string; nome: string; link: string }>(
        `SELECT id, email, nome, link FROM pix WHERE vence <= ? ORDER BY vence LIMIT ?`, agora, MAX_POR_ALARME)
      .toArray();
    for (const p of vencidos) {
      const ja = this.sql.exec(`SELECT 1 FROM enviados WHERE email = ?`, p.email).toArray().length > 0;
      let ok = true;
      if (!ja) ok = await enviarEmail(this.env, p);
      if (ok) {
        this.sql.exec(`DELETE FROM pix WHERE id = ?`, p.id);
        if (!ja) this.sql.exec(`INSERT OR REPLACE INTO enviados (email, quando) VALUES (?, ?)`, p.email, agora);
      } else {
        // tenta de novo em 15 min; desiste depois de 24 h
        this.sql.exec(`UPDATE pix SET vence = ? WHERE id = ? AND vence > ?`, agora + 15 * 60_000, p.id, agora - 864e5);
        this.sql.exec(`DELETE FROM pix WHERE id = ? AND vence <= ?`, p.id, agora - 864e5);
      }
    }
    const prox = this.sql.exec<{ v: number | null }>(`SELECT MIN(vence) AS v FROM pix`).one().v;
    if (prox !== null) await this.ctx.storage.setAlarm(Math.max(prox, Date.now() + 1000));
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

async function enviarEmail(env: EnvLembretes, p: Pedido): Promise<boolean> {
  if (!env.RESEND_API_KEY) { console.log("lembrete: sem RESEND_API_KEY"); return true; }
  const remetente = env.LEMBRETE_REMETENTE || "Depois da Ceia <contato@depoisdaceia.com.br>";
  const contato = env.CONTATO || "contato@depoisdaceia.com.br";
  const nome = p.nome ? `, ${esc(p.nome)}` : "";
  const link = esc(p.link);
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f6efe3;font-family:Arial,Helvetica,sans-serif;color:#2b1d14">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#fffaf2;border-radius:14px;padding:28px">
<tr><td>
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#b3392a;margin:0 0 12px"><b>Depois da Ceia</b></p>
<h1 style="font-size:22px;line-height:1.3;margin:0 0 14px">Seu kit ainda está esperando${nome} 🎄</h1>
<p style="font-size:16px;line-height:1.55;margin:0 0 14px">Você gerou o Pix do kit <b>Depois da Ceia</b>, mas o pagamento ainda não chegou. Se ainda quiser as brincadeiras para a ceia e para a virada, é só concluir por aqui:</p>
<p style="margin:22px 0"><a href="${link}" style="display:inline-block;background:#b3392a;color:#fff;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:10px;font-size:16px">Concluir minha compra</a></p>
<p style="font-size:14px;line-height:1.5;color:#5a4636;margin:0 0 14px">Se o Pix anterior já expirou, a página gera um novo na hora. Se você já pagou, pode ignorar esta mensagem: o acesso chega no seu e-mail assim que o pagamento for confirmado.</p>
<p style="font-size:14px;line-height:1.5;color:#5a4636;margin:0">Dúvidas? É só responder este e-mail.</p>
</td></tr></table>
<p style="font-size:12px;color:#8a7766;margin:16px 0 0">Você recebeu esta mensagem uma única vez porque iniciou uma compra em depoisdaceia.com.br.</p>
</td></tr></table></body></html>`;
  const texto = `Oi${p.nome ? `, ${p.nome}` : ""}!\n\nVocê gerou o Pix do kit Depois da Ceia, mas o pagamento ainda não chegou. Se ainda quiser, é só concluir por aqui:\n${p.link}\n\nSe o Pix anterior já expirou, a página gera um novo na hora. Se você já pagou, pode ignorar esta mensagem.\n\nDúvidas? Responda este e-mail.\nDepois da Ceia`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `pix-${p.id}` },
    body: JSON.stringify({
      from: remetente, to: [p.email], reply_to: contato,
      subject: "Seu Pix do Depois da Ceia ainda não foi pago",
      html, text: texto,
    }),
  });
  console.log(`lembrete pix ${r.status}`); // sem e-mail no log
  return r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429); // erro 4xx (endereço inválido etc.) não repete
}
