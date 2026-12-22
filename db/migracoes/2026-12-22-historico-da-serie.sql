/*
 * Recorrentes: manter o histórico entre as ocorrências (22/12/2026).
 *
 * Cada ocorrência de uma recorrente é uma tarefa própria, e os anexos, os comentários e a Timeline ficavam
 * presos na anterior. Com a opção marcada, a tarefa MOSTRA os das anteriores: nada é copiado, só lido.
 *
 *   gestor.tarefas.serie_id          o que liga as ocorrências: o id da primeira conhecida. NULL = ainda sem
 *                                    ligação. O servidor preenche ao criar a próxima, e nas antigas quando
 *                                    alguém marca a opção. Sem FK: é só um rótulo comum.
 *   gestor.tarefas.manter_historico  a caixa "Manter o histórico nas próximas". Nasce desligada.
 *   IX_tarefas_serie                 achar as ocorrências de uma série. Filtrado: a tarefa comum não entra.
 *
 * Só ACRESCENTA. Nenhuma tarefa muda de comportamento até alguém marcar a caixa. Sem GRANT novo: o
 * `appconecta` já lê e grava em gestor.tarefas.
 *
 * ORDEM: roda ANTES de subir o código. Sem as colunas, a lista de tarefas do CONECTA falharia para todos.
 *
 * Pode rodar mais de uma vez: cada passo confere se já foi feito.
 *
 * Para desfazer (só depois de o código que lê as colunas sair do ar):
 *   DROP INDEX IX_tarefas_serie ON gestor.tarefas;
 *   ALTER TABLE gestor.tarefas DROP CONSTRAINT DF_gestor_manter_historico;
 *   ALTER TABLE gestor.tarefas DROP COLUMN manter_historico, serie_id;
 */

IF COL_LENGTH('gestor.tarefas', 'serie_id') IS NULL
  ALTER TABLE gestor.tarefas ADD serie_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('gestor.tarefas', 'manter_historico') IS NULL
  ALTER TABLE gestor.tarefas ADD manter_historico BIT NOT NULL
    CONSTRAINT DF_gestor_manter_historico DEFAULT ((0));
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes
                WHERE name = 'IX_tarefas_serie'
                  AND object_id = OBJECT_ID(N'gestor.tarefas'))
  CREATE NONCLUSTERED INDEX IX_tarefas_serie
    ON gestor.tarefas (serie_id, criada_em)
    WHERE serie_id IS NOT NULL;
GO
