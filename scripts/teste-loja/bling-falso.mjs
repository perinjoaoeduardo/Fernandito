// Bling de mentira pra testar a loja localmente (porta 3998).
// POST /_ctl muda o comportamento: rejeitar nota, travar nota em "aguardando".
import http from "node:http";
const flags = {
  nfeReject: false,
  nfeStuck: false,
  celularReject: false,
  saldos: {},
  // Aba "Emitir nota": ST diferente do normal (total não bate) e saldo da lata.
  stRatio: 1.18672,
  saldoLata: 9999,
  // Token vencido: a próxima chamada (fora /oauth) responde 401 uma vez.
  expire401Once: false,
};
const calls = { refresh: 0 };
const contacts = [];
const idByCodigo = new Map();
const codigoById = new Map();
const throttled = new Set();
const sales = new Map();
const nfes = new Map();
const baixas = [];
let nextId = 5000;
const send = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
http
  .createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    // O pedido de token vai em formulário (não JSON): não pode derrubar o servidor.
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      body = Object.fromEntries(new URLSearchParams(raw));
    }
    const url = new URL(req.url, "http://x");
    const p = url.pathname.replace(/^\/Api\/v3/, "");
    let m0;
    if (p === "/oauth/token") {
      calls.refresh++;
      return send(res, 200, {
        access_token: "bling-novo-" + calls.refresh,
        refresh_token: "r-" + calls.refresh,
        expires_in: 21600,
      });
    }
    if (flags.expire401Once && p !== "/_ctl") {
      flags.expire401Once = false;
      return send(res, 401, { error: { description: "invalid_token" } });
    }
    if (p === "/_ctl") {
      Object.assign(flags, body.flags ?? {});
      if (body.atender) sales.get(String(body.atender)).situacao = { id: 9 };
      // Nota feita à mão no Bling (venda manual / bonificação), sem pedido do site.
      if (body.notaManual) {
        const id = nextId++;
        nfes.set(String(id), { id, numero: String(id - 4900), situacao: 5, ...body.notaManual });
      }
      return send(res, 200, {
        flags,
        calls,
        sales: [...sales.values()],
        nfes: [...nfes.values()],
        contacts,
      });
    }
    // Igual ao real: limite por segundo. A 1ª busca de contato de cada CPF
    // responde 429; o site tem que esperar e tentar de novo.
    if (p === "/contatos" && req.method === "GET") {
      const doc = url.searchParams.get("numeroDocumento") ?? "";
      if (!throttled.has(doc)) {
        throttled.add(doc);
        return send(res, 429, {
          error: { description: "O limite de requisições por segundo foi atingido" },
        });
      }
      const achou = contacts.find((c) => c.numeroDocumento === doc);
      return send(res, 200, { data: achou ? [{ id: achou.id }] : [] });
    }
    if ((m0 = p.match(/^\/contatos\/(\d+)$/)) && req.method === "GET") {
      const c = contacts.find((x) => String(x.id) === m0[1]);
      return c ? send(res, 200, { data: c }) : send(res, 404, {});
    }
    if (p === "/contatos" && req.method === "POST") {
      // Igual ao real: celular fora do padrão (ex.: não começa com 9) é recusado.
      if (flags.celularReject && body.celular)
        return send(res, 400, {
          error: {
            description:
              "O contato não pode ser salvo, pois ocorreram problemas em sua validação. (É necessário preencher corretamente o campo Celular)",
          },
        });
      const id = nextId++;
      contacts.push({ ...body, id });
      return send(res, 201, { data: { id } });
    }
    if (p.startsWith("/campos-customizados")) return send(res, 200, { data: [] });
    if (p === "/produtos") {
      const data = url.searchParams.getAll("codigos[]").map((c) => {
        if (!idByCodigo.has(c)) {
          idByCodigo.set(c, 100 + idByCodigo.size);
          codigoById.set(idByCodigo.get(c), c);
        }
        return { id: idByCodigo.get(c), codigo: c };
      });
      return send(res, 200, { data });
    }
    if (p === "/depositos") return send(res, 200, { data: [{ id: 7, padrao: true }] });
    // Formas de pagamento (tipo 17 = Pix, 3 = cartão de crédito, como na NF-e).
    if (p === "/formas-pagamentos")
      return send(res, 200, {
        data: [
          { id: 11, descricao: "Dinheiro", tipoPagamento: 1 },
          { id: 17, descricao: "Pix", tipoPagamento: 17 },
          { id: 33, descricao: "Cartão de crédito", tipoPagamento: 3 },
        ],
      });
    if (p === "/estoques" && req.method === "POST") {
      baixas.push(body);
      return send(res, 201, { data: { id: nextId++ } });
    }
    if (p === "/_baixas") return send(res, 200, { baixas });
    if (p === "/estoques/saldos")
      return send(res, 200, {
        // flags.saldos: { "<codigo>": n } — os ids seguem a ordem dos códigos
        // pedidos em /produtos (100, 101, …), então guardamos por código.
        data: url.searchParams.getAll("idsProdutos[]").map((id) => ({
          produto: { id: Number(id) },
          saldoVirtualTotal:
            id === "16718234916"
              ? flags.saldoLata
              : (flags.saldos[codigoById.get(Number(id))] ?? 9999),
        })),
      });
    if (p === "/pedidos/vendas" && req.method === "GET") {
      const contato = url.searchParams.get("idContato");
      if (contato)
        return send(res, 200, {
          data: [...sales.values()]
            .filter((s) => String(s.contato?.id) === contato)
            .map(({ id, numero }) => ({ id, numero })),
        });
      const n = url.searchParams.get("numerosLojas[]");
      return send(res, 200, { data: [...sales.values()].filter((s) => s.numeroLoja === n) });
    }
    // Como o real: venda igual à última salva é recusada (flag identica).
    if (p === "/pedidos/vendas" && req.method === "POST" && flags.identica)
      return send(res, 400, {
        error: {
          description:
            "A venda não pode ser salva, pois ocorreram problemas em sua validação. (Informações idênticas a última venda salva, altere alguma informação caso deseje prosseguir)",
        },
      });
    if (p === "/pedidos/vendas" && req.method === "POST") {
      const id = nextId++;
      sales.set(String(id), { ...body, id, numero: id - 4000, situacao: { id: 15 } });
      return send(res, 201, { data: { id, numero: id - 4000 } });
    }
    let m;
    if ((m = p.match(/^\/pedidos\/vendas\/(\d+)\/gerar-nfe$/))) {
      const s = sales.get(m[1]);
      if (s.notaFiscal) return send(res, 400, { error: { description: "já tem nota" } });
      const id = nextId++;
      // Igual ao real: a nota do pedido carrega o número do pedido na loja.
      // Total da nota: itens (- desconto) e, na natureza com ST (5401), o ST
      // por cima (≈ 18,672%, como no Bling de verdade em nov/2026).
      const base = (s.itens ?? []).reduce((n, i) => n + i.valor * i.quantidade, 0);
      const st = (s.itens ?? []).some((i) => i.naturezaOperacao?.id === 15111699959);
      nfes.set(String(id), {
        id,
        valorNota: Math.round(base * (st ? flags.stRatio : 1) * 100) / 100,
        itens: (s.itens ?? []).map((i) => ({
          cfop:
            { 15111699959: "5401", 15111699949: "5910", 15112000710: "6101" }[
              i.naturezaOperacao?.id
            ] ?? "5101",
        })),
        numero: String(id - 4900),
        situacao: 1,
        chaveAcesso: null,
        numeroPedidoLoja: s.numeroLoja,
        loja: { id: 2 },
      });
      s.notaFiscal = { id };
      return send(res, 200, { data: { id } });
    }
    if ((m = p.match(/^\/pedidos\/vendas\/(\d+)$/))) {
      const s = sales.get(m[1]);
      if (!s) return send(res, 404, {});
      if (req.method === "PUT") {
        Object.assign(s, body, { id: s.id });
        s.puts = (s.puts ?? 0) + 1;
        return send(res, 200, { data: { id: s.id } });
      }
      return send(res, 200, { data: s });
    }
    if (p === "/naturezas-operacoes")
      return send(res, 200, {
        data: [
          { id: 1, descricao: "Venda de produção a não contribuinte - Consumidor final" },
          { id: 7, descricao: "Bonificação" },
        ],
      });
    // Lista de notas: como o real, sem as canceladas.
    if (p === "/nfe" && req.method === "GET")
      return send(res, 200, {
        data: [...nfes.values()]
          .filter((n) => n.situacao !== 2)
          .map(({ id, numero, situacao }) => ({ id, numero, situacao })),
      });
    if ((m = p.match(/^\/nfe\/(\d+)\/enviar$/))) {
      const n = nfes.get(m[1]);
      n.sent = (n.sent ?? 0) + 1;
      n.enviarEmail = url.searchParams.get("enviarEmail");
      n.linkPDF = `https://bling.example/nfe-${n.id}.pdf?k=${Date.now()}`;
      n.situacao = flags.nfeReject ? 4 : flags.nfeStuck ? 3 : 5;
      if (n.situacao === 5) n.chaveAcesso = "4326" + String(n.id).padStart(40, "0");
      return send(res, 200, { data: {} });
    }
    if ((m = p.match(/^\/nfe\/(\d+)$/))) {
      const n = nfes.get(m[1]);
      if (n.situacao === 3 && !flags.nfeStuck) {
        n.situacao = 5;
        n.chaveAcesso = "4326" + String(n.id).padStart(40, "0");
      }
      return send(res, 200, { data: n });
    }
    send(res, 404, { error: { description: "rota falsa não existe: " + p } });
  })
  .listen(3998, () => console.log("Bling falso na 3998"));
