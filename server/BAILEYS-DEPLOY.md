# Baileys no Railway

Consulte o [relatório de diagnóstico e validação](BAILEYS-DIAGNOSTICO.md) antes da publicação. A segunda etapa requer 48 a 72 horas de homologação exclusiva.

## Homologação da segunda etapa

**PENDENTE.** Faltam uma conta WhatsApp exclusiva de homologação já vinculada, um destinatário de teste autorizado, um serviço isolado com PostgreSQL e chave próprios, acesso a métricas e autorização para o ensaio. Nunca importar credenciais do cliente. O ambiente deve permitir saída para WhatsApp e coleta dos logs sem dados pessoais. Nenhuma nova variável obrigatória ou migração adicional. RAILWAY_GIT_COMMIT_SHA e RAILWAY_REPLICA_ID são metadados opcionais. Conferir manualmente o SHA do deployment quando sha estiver nulo.

1. **Preparação.** Registrar o SHA do candidato, versões do Node e da biblioteca, fuso UTC, banco dedicado, migrações, réplica, CPU, RAM e espaço inicial. Conferir as 108 verificações automatizadas e executar o teste PostgreSQL local. Não começar se existirem duas instâncias com a mesma conta.
2. **Horas 0 a 12.** Validar abertura, posse única, três listeners da aplicação, escrita e recibos com tráfego de teste autorizado nos dois sentidos. Usar mensagens identificadas por sequência fictícia no roteiro externo. Não incluir conteúdo ou identificadores nos logs. Conferir no telefone a recepção e no painel a confirmação. Nenhum envio periódico para manter a conexão.
3. **Horas 12 a 24.** Em homologação autorizada, simular uma interrupção curta da rede e uma troca ordenada da instância. Esperar recuperação sem novo pareamento, confirmar um único dono e conferir a fila antes e depois. Registrar separadamente incidentes induzidos. Não executar logout.
4. **Horas 24 a 48.** Acompanhar o período de uso habitual e o período ocioso. Comparar os mesmos horários das ocorrências em Rio Branco. Se permitido, testar indisponibilidade breve do banco isolado e retorno da trava. Conferir a entrega de avisos válidos e ausência de repetição dos resultados inconclusivos.
5. **Horas 48 a 72.** Preferir mais um ciclo diário sem intervenção. Registrar fim, duração real, lacunas e ocorrências. Se houver troca de versão, iniciar novo período completo de comparação sem compartilhar uma sessão simultaneamente.

### Coleta e aceitação

- Por minuto, guardar hora UTC, SHA, instância, geração, tempo conectado, motivo e código das quedas, reconexões e latência, intervenção manual, saúde, posse, listeners, Bad MAC, falhas, IDs afetados, envelopes, retries, limites, falhas de gravação, recibos, fila, RAM, CPU e reinícios. Usar interval.windowMs para normalizar janelas. Marcar amostras ausentes, sem substituí-las por zero.
- Por hora, acompanhar volume do banco e das tabelas de autenticação, eventos e operações, conexões, latência do PostgreSQL e backlog vencido. Comparar IDs afetados com envelopes e pedidos de retry, sem exportar os próprios IDs. Grandes razões de Bad MAC por falha e de envelopes por ID medem fenômenos diferentes.
- Por teste de mensagem, anotar sequência de controle, direção, horário, submissão, confirmação, entrega observada e eventual duplicidade. Leitura é opcional. Conferir o telefone de homologação para validar recebimento, pois a telemetria de entrada é indireta.
- Aceitar somente após 48 horas completas, idealmente 72, com cobertura documentada, sem intervenção manual imprevista, reenvio duplicado, concorrência, perda de gravações ou bloqueio persistente. Exigir recuperação dos incidentes transitórios e explicar janelas degradadas. Investigar imediatamente duas janelas unhealthy consecutivas, sequência de 500, crescimento sem recuperação da fila ou pressão sustentada nos recursos. Um intervalo unknown sem tráfego não é evidência de falha ou sucesso.

### Publicação e reversão

**PENDENTE de autorização explícita.** Após o ensaio, registrar o SHA e comparar com o publicado. Revisar o risco de manter a rc14 frente ao [PR 3107](https://github.com/WhiskeySockets/Baileys/pull/3107). Um novo candidato com outra biblioteca exige homologação própria. Seguir a publicação pausada descrita abaixo. Verificar saúde, confirmações, persistência e posse após o retorno. Interromper a expansão se reaparecer a tempestade. Em regressão, pausar e restaurar o deployment compatível previamente validado, preservando banco, tabelas, chave e reservas de envio. Evitar retorno à revisão sem trava ou remoção automática de credenciais. Não usar reconexão repetida para limpar alertas.

## Preparação

1. Use a revisão auditada posterior a 9a6f8b8. Antes de integrar, impeça o deploy automático da main enquanto prepara a janela de publicação. Não publique a branch em um segundo serviço ligado ao banco da cliente.
2. Faça backup do PostgreSQL, confirme que ele pode ser restaurado em ambiente isolado e preserve a chave BAILEYS_AUTH_ENCRYPTION_KEY separadamente. Não imprima, troque ou regenere esse segredo. Use o mesmo banco e uma conexão direta, sem pool por transação. A API usa uma conexão PostgreSQL adicional.
3. Mantenha uma réplica, uma região e um único backend para essa conta. Verifique se não há um servidor local, preview ou worker com uma cópia da sessão. A trava só coordena processos atualizados no mesmo banco. Desative o modo de suspensão automática do serviço.
4. Em uma cópia isolada do banco, sem iniciar o WhatsApp, entre em `server` com `cd server` e rode `npx prisma migrate status`. As novas migrações são 202612200001_baileys_events, 202612200002_baileys_audit e 202612210001_baileys_dispatch. Inspecione outras pendências antes de prosseguir. Teste o deploy das migrações na cópia. Não use reset, db push ou seed em produção.
5. Teste a interface em homologação com uma conta exclusiva para testes, mediante autorização. Valide a troca de instância, a retomada de uma sessão salva, a fila e o histórico. O teste de infraestrutura do repositório usa um transporte simulado.

## Primeira publicação

Configure o serviço da API a partir da raiz do repositório. A interface é publicada separadamente, com o endereço da API de produção.

| Campo | Valor |
|---|---|
| Root Directory | / |
| Build | `npm ci && npm ci --prefix server && npm --prefix server run db:generate` |
| Pre-deploy | `npm run db:deploy` |
| Start | `node server/src/index.js` |
| Healthcheck | `/api/health` |
| BAILEYS_AUTO_RESUME | `false` na primeira fase |
| RAILWAY_DEPLOYMENT_OVERLAP_SECONDS | `0` |
| RAILWAY_DEPLOYMENT_DRAINING_SECONDS | `120` |
| WHATSAPP_PROVIDER | `baileys` |

1. Programe um período de baixo volume. Verifique se não há envios em andamento. A implementação antiga não tem a trava nem o novo encerramento gracioso. Evite aplicar variáveis separadamente sobre a revisão antiga. Prepare o código e a configuração pausada como uma única mudança.
2. Publique a API corrigida com BAILEYS_AUTO_RESUME=false e os valores acima. Verifique o sucesso do pré-deploy, do healthcheck e a saída completa do processo antigo. Não use o botão Desconectar. É esperada uma pausa dos envios durante a troca. Lembretes vencidos podem ser descartados segundo os prazos já existentes.
3. Publique o frontend da mesma revisão. Confirme no painel administrativo a indicação de manutenção. A rota autenticada GET /api/admin/whatsapp/baileys deve mostrar paused=true. O healthcheck sozinho valida somente API e banco.
4. Guarde o identificador desse deployment pausado para rollback. Confira que não há processo antigo executando a sessão. Se ainda houver alguma instância antiga, mantenha a pausa.
5. No mesmo serviço, altere apenas BAILEYS_AUTO_RESUME para true e publique a alteração. A retomada usa somente credenciais vinculadas. A ausência da variável mantém compatibilidade com a retomada automática. O valor false bloqueia também as ações manuais de conexão e remoção durante a transição.
6. Aguarde o registro de transporte aberto por 120 segundos e avalie a saúde operacional separadamente. Monitore por pelo menos 15 minutos, incluindo o telefone, a fila e a aba WhatsApp. Confira que não houve sessão substituída, tentativas repetidas ou erros de persistência. Confirme a entrega com um destinatário de teste autorizado antes de considerar a operação validada.

## Interrupção e rollback

- Se o pré-deploy falhar, examine o erro e o estado das migrações antes de repetir. Não marque uma migração como concluída sem verificar os objetos reais.
- Se houver instabilidade, reaplique BAILEYS_AUTO_RESUME=false na versão corrigida. Espere a instância ativa terminar e confirme a pausa. Nunca use Desconectar para manutenção.
- A ação Rollback do Railway restaura a imagem e as variáveis anteriores. Prefira o deployment corrigido pausado guardado na primeira fase. Confira a chave e o destino do banco. Mantenha as três migrações aditivas. Não reverta o banco, pois pode haver dados posteriores à publicação.
- Para retornar a código anterior sem a trava, primeiro pare todas as instâncias que controlam a sessão. Não use rollback direto para uma versão que ignore a pausa. Prefira uma correção da versão pausada. Não reinicie a versão antiga sobre a mesma sessão sem análise e autorização.
- Se a sessão estiver inválida, verifique chave, banco e dispositivos vinculados. Testar sessão salva é uma ação administrativa explícita, limitada a uma vez por minuto. Ela mantém o bloqueio até completar dois minutos estáveis. O botão Desconectar remove as credenciais após confirmação. Não o use sem autorização da responsável.

## Diagnóstico e limites

- O dono mantém a trava PostgreSQL (5241, 7001) em uma conexão dedicada. Erro ou fim dessa conexão interrompe o transporte local. A posse é consultada a cada 1,5 segundo e antes do envio. A falta de resposta tem timeout de 3 segundos e temporizador de segurança de 5 segundos. Um novo dono espera 6 segundos após término inesperado de uma conexão ativa. Pausa do processo, partição ou SIGKILL não oferecem garantia de detecção instantânea.
- Para quedas recuperáveis, as esperas de referência são 2, 4, 8, 16, 32 e 60 segundos. Depois continuam em 60 segundos, com variação aleatória de até 20% a cada tentativa. O primeiro 515 usa 250 ms com a mesma variação. Inicialização e abertura têm limites separados de 45 segundos. 401 e 411 bloqueiam a sessão. 403 e 440 suspendem tentativas.
- Um 500 com vínculo salvo e sem bloqueio anterior permite cinco retomadas com recuo progressivo. O sexto suspende o ciclo e requer análise. Dois minutos de transporte aberto zeram o contador de transporte. Conferir health separadamente. Se uma revisão anterior gravou bloqueio, investigue o histórico antes de autorizar revalidação. A publicação preserva bloqueios anteriores.
- Envios são serializados com no mínimo 3 segundos entre inícios por processo. Itens que perderam conexão antes do envio voltam para a fila. Resultados incertos exigem conferência manual para evitar duplicidade. Não existe garantia de entrega exatamente uma vez pelo WhatsApp.
- O painel exibe os 30 eventos mais recentes. Há um índice por data e limpeza ao obter a trava e a cada 24 horas, com retenção de 90 dias e exceção para o último registro de recuperação. Não são coletados conteúdo, telefone, credenciais, QR ou detalhes de exceções no histórico. Falhas Bad MAC são agregadas. Se o banco estiver indisponível, consulte também o log de execução.
- Os perfis ROOT e ADMIN podem revalidar, remover o vínculo e enviar mensagens. MANAGER mantém as permissões existentes para consultar o estado e parear. Revise a lista de gestores autorizados.

## Teste de infraestrutura

Configure BAILEYS_TEST_DATABASE_URL apontando para um PostgreSQL local de testes com permissão de criar esquema. Execute `node server/scripts/check-baileys-owner.js`. O teste cria e remove apenas o esquema descartável dele. Usa transporte simulado e verifica concorrência, perda de conexão, falta de resposta, perda da trava, leitura por novo processo Node, retenção e bloqueio de sessão inválida.

[Encerramento de deployments](https://docs.railway.com/deployments/deployment-teardown) · [Pré-deploy](https://docs.railway.com/deployments/pre-deploy-command) · [Rollback](https://docs.railway.com/deployments/deployment-actions)
