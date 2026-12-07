/**
 * Cache da conferência de sessão na IAM (`/api/auth/resolve`), sem dependências
 * para poder ser testado sozinho.
 *
 * Por que existe (incidente de 04/12/2026, 15:56–15:59): o pool de banco da IAM
 * travou por uns 3 minutos. O cache antigo só servia respostas com menos de 60 s;
 * depois disso, todo clique esperava a IAM até o timeout. As telas penduraram,
 * as pessoas recarregaram, e cada recarga virou mais um pedido igual na fila da
 * IAM (282 "Server Fn Error: aborted" num minuto). Três regras resolvem:
 *
 * 1. **Fresco** (até `frescoMs`): devolve direto, como antes.
 * 2. **Velho** (até `velhoMaxMs`, e o token ainda dentro do `exp`): devolve na
 *    hora e reconfere em segundo plano. Se a IAM recusar (401/403), a entrada
 *    sai do cache e o pedido seguinte já é barrado. A revogação atrasa um
 *    pedido, não minutos. Se a IAM estiver fora, ninguém percebe.
 * 3. **Pedidos iguais simultâneos viram um só** (`emVoo`): dez abas abertas
 *    não mandam dez conferências do mesmo token.
 *
 * Sem entrada (ou mais velha que `velhoMaxMs`), espera a IAM, como sempre foi:
 * nunca se libera uma sessão que a IAM não validou recentemente.
 */

export interface OpcoesCacheDeSessao {
  /** Até aqui a resposta é usada sem reconferir. */
  frescoMs: number;
  /** Até aqui a resposta ainda é usada enquanto se reconfere em segundo plano. */
  velhoMaxMs: number;
  /** Teto de entradas. Passou disso, saem as mais antigas. */
  maxEntradas: number;
  /** A IAM recusou o token (401/403): a entrada tem de sair do cache. */
  ehRecusa: (erro: unknown) => boolean;
  /** Falso quando o token já venceu: aí não se usa resposta velha. */
  tokenAindaValido?: (token: string) => boolean;
  /** Avisado quando a reconferência em segundo plano falha por outro motivo. */
  aoFalharEmSegundoPlano?: (erro: unknown) => void;
  agora?: () => number;
}

export interface CacheDeSessao<T> {
  obter(token: string): Promise<T>;
  esquecer(token: string): void;
  /** Idade em ms da entrada; 0 quando não há. */
  idadeMs(token: string): number;
  /** Só para testes e depuração. */
  tamanho(): number;
}

export function criarCacheDeSessao<T>(
  buscar: (token: string) => Promise<T>,
  op: OpcoesCacheDeSessao,
): CacheDeSessao<T> {
  const agora = op.agora ?? Date.now;
  const cache = new Map<string, { at: number; dados: T }>();
  const emVoo = new Map<string, Promise<T>>();

  function guardar(token: string, dados: T) {
    // apaga antes de gravar para a entrada ir para o fim da ordem de inserção
    cache.delete(token);
    cache.set(token, { at: agora(), dados });
    if (cache.size <= op.maxEntradas) return;
    const limite = agora() - op.velhoMaxMs;
    for (const [k, v] of cache) if (v.at < limite) cache.delete(k);
    for (const k of cache.keys()) {
      if (cache.size <= op.maxEntradas) break;
      cache.delete(k);
    }
  }

  function conferir(token: string): Promise<T> {
    const atual = emVoo.get(token);
    if (atual) return atual;
    const p = buscar(token)
      .then((dados) => {
        guardar(token, dados);
        return dados;
      })
      .catch((e: unknown) => {
        if (op.ehRecusa(e)) cache.delete(token);
        throw e;
      })
      .finally(() => emVoo.delete(token));
    emVoo.set(token, p);
    return p;
  }

  return {
    obter(token) {
      const hit = cache.get(token);
      if (hit) {
        const idade = agora() - hit.at;
        if (idade < op.frescoMs) return Promise.resolve(hit.dados);
        if (idade < op.velhoMaxMs && (op.tokenAindaValido?.(token) ?? true)) {
          conferir(token).catch((e: unknown) => {
            if (!op.ehRecusa(e)) op.aoFalharEmSegundoPlano?.(e);
          });
          return Promise.resolve(hit.dados);
        }
      }
      return conferir(token);
    },
    esquecer(token) {
      cache.delete(token);
    },
    idadeMs(token) {
      const hit = cache.get(token);
      return hit ? agora() - hit.at : 0;
    },
    tamanho: () => cache.size,
  };
}

/**
 * Lê o `exp` do JWT sem verificar a assinatura. Só serve para decidir se ainda
 * vale usar uma resposta que a IAM já deu para este mesmo token, nunca para
 * aceitar um token novo. Token sem `exp` legível é tratado como válido; a IAM
 * decide na próxima conferência.
 */
export function jwtAindaNoPrazo(token: string, agoraMs: number = Date.now()): boolean {
  try {
    const parte = token.split(".")[1];
    if (!parte) return true;
    const json = JSON.parse(Buffer.from(parte, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof json.exp !== "number" || json.exp * 1000 > agoraMs;
  } catch {
    return true;
  }
}
