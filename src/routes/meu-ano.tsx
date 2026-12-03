import { Suspense, lazy } from "react";
import { Navigate, createFileRoute, useNavigate } from "@tanstack/react-router";
import { FluxoLayout } from "@/components/fluxo-layout";
import { RETROSPECTIVA_DO_ANO_LIBERADA } from "@/lib/retrospectiva-liberada";

export const Route = createFileRoute("/meu-ano")({
  head: () => ({ meta: [{ title: "Meu ano · SGL - CONECTA" }] }),
  component: MeuAno,
});

/*
 * A Retrospectiva do ano (02/12/2026: "quero o ano inteiro... tipo o Spotify, deixa top").
 * No ar com o item "Meu ano" no menu e uma leva de Novidades. `?previa=1` mostra o selo PRÉVIA e
 * não posta no mural; `&ano=AAAA` abre outro ano (de 2026 até o atual).
 */

const TelasDoAno = lazy(() => import("@/components/wrapped/retrospectiva-ano-telas"));

/** Em janeiro, a retrospectiva é a do ano que acabou de fechar; depois, a do ano corrente. */
function anoPadrao(): number {
  const agora = new Date(Date.now() - 3 * 3600_000);
  const ano = agora.getUTCFullYear();
  return agora.getUTCMonth() === 0 && ano > 2026 ? ano - 1 : ano;
}

function MeuAno() {
  const navegar = useNavigate();
  const busca = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const previa = busca?.get("previa") === "1";
  if (!RETROSPECTIVA_DO_ANO_LIBERADA && !previa) return <Navigate to="/" />;

  const pedido = Number(busca?.get("ano"));
  const anoAtual = new Date(Date.now() - 3 * 3600_000).getUTCFullYear();
  const ano =
    Number.isInteger(pedido) && pedido >= 2026 && pedido <= anoAtual ? pedido : anoPadrao();

  return (
    <FluxoLayout title="Meu ano">
      <Suspense fallback={null}>
        <TelasDoAno ano={ano} previa={previa} aoFechar={() => void navegar({ to: "/" })} />
      </Suspense>
    </FluxoLayout>
  );
}
