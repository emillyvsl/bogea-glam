# Baileys no Railway

## Preparação

1. Use a revisão auditada posterior a 9a6f8b8. Antes de integrar, impeça o deploy automático da main enquanto prepara a janela de publicação. Não publique a branch em um segundo serviço ligado ao banco da cliente.
2. Faça backup do PostgreSQL, confirme que ele pode ser restaurado em ambiente isolado e preserve a chave BAILEYS_AUTH_ENCRYPTION_KEY separadamente. Não imprima, troque ou regenere esse segredo. Use o mesmo banco e uma conexão direta, sem pool por transação. A API usa uma conexão PostgreSQL adicional.
3. Mantenha uma réplica, uma região e um único backend para essa conta. Verifique se não há um servidor local, preview ou worker com uma cópia da sessão. A trava só coordena processos atualizados no mesmo banco. Desative o modo de suspensão automática do serviço.
4. Em uma cópia isolada do banco, sem iniciar o WhatsApp, entre em `server` com `cd server` e rode `npx prisma migrate status`. As novas migrações são 202612200001_baileys_events e 202612200002_baileys_audit. Inspecione outras pendências antes de prosseguir. Teste o deploy das migrações na cópia. Não use reset, db push ou seed em produção.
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
6. Aguarde o registro de conexão estável após 120 segundos. Monitore por pelo menos 15 minutos, incluindo o telefone, a fila e a aba WhatsApp. Confira que não houve sessão substituída, tentativas repetidas ou erros de persistência. Confirme a entrega com um destinatário de teste autorizado antes de considerar a operação validada.

## Interrupção e rollback

- Se o pré-deploy falhar, examine o erro e o estado das migrações antes de repetir. Não marque uma migração como concluída sem verificar os objetos reais.
- Se houver instabilidade, reaplique BAILEYS_AUTO_RESUME=false na versão corrigida. Espere a instância ativa terminar e confirme a pausa. Nunca use Desconectar para manutenção.
- A ação Rollback do Railway restaura a imagem e as variáveis anteriores. Prefira o deployment corrigido pausado guardado na primeira fase. Confira a chave e o destino do banco. Mantenha as duas migrações aditivas. Não reverta o banco, pois pode haver dados posteriores à publicação.
- Para retornar a código anterior sem a trava, primeiro pare todas as instâncias que controlam a sessão. Não use rollback direto para uma versão que ignore a pausa. Prefira uma correção da versão pausada. Não reinicie a versão antiga sobre a mesma sessão sem análise e autorização.
- Se a sessão estiver inválida, verifique chave, banco e dispositivos vinculados. Testar sessão salva é uma ação administrativa explícita, limitada a uma vez por minuto. Ela mantém o bloqueio até completar dois minutos estáveis. O botão Desconectar remove as credenciais após confirmação. Não o use sem autorização da responsável.

## Diagnóstico e limites

- O dono mantém a trava PostgreSQL (5241, 7001) em uma conexão dedicada. Erro ou fim dessa conexão interrompe o transporte local. A posse é consultada a cada 1,5 segundo e antes do envio. A falta de resposta tem timeout de 3 segundos e temporizador de segurança de 5 segundos. Um novo dono espera 6 segundos após término inesperado de uma conexão ativa. Pausa do processo, partição ou SIGKILL não oferecem garantia de detecção instantânea.
- Para falhas temporárias, o sistema aguarda 2, 4, 8, 16, 32, 60, 60 e 60 segundos entre tentativas. Inicialização e abertura têm limites separados de 45 segundos. 401 e 411 bloqueiam a sessão. 403 e 440 suspendem tentativas.
- O erro 500 (badSession) em conexão aberta ou em reconexão permite reutilizar o vínculo salvo nas três primeiras tentativas do ciclo (2, 4 e 8 segundos). As tentativas anteriores do mesmo ciclo contam para esse limite. Dois minutos de conexão contínua zeram o contador. Um 500 na primeira abertura, na revalidação administrativa ou após esgotar esse limite exige intervenção pelo painel. Confira os dispositivos vinculados e use “Testar sessão salva”.
- Envios são serializados com no mínimo 3 segundos entre inícios por processo. Itens que perderam conexão antes do envio voltam para a fila. Resultados incertos exigem conferência manual para evitar duplicidade. Não existe garantia de entrega exatamente uma vez pelo WhatsApp.
- O painel exibe os 30 eventos mais recentes. Há um índice por data e limpeza ao obter a trava e a cada 24 horas, com retenção de 90 dias e exceção para o último registro de recuperação. Não são coletados conteúdo, telefone, credenciais, QR ou detalhes de exceções no histórico. Falhas Bad MAC são agregadas. Se o banco estiver indisponível, consulte também o log de execução.
- Os perfis ROOT e ADMIN podem revalidar, remover o vínculo e enviar mensagens. MANAGER mantém as permissões existentes para consultar o estado e parear. Revise a lista de gestores autorizados.

## Teste de infraestrutura

Configure BAILEYS_TEST_DATABASE_URL apontando para um PostgreSQL local de testes com permissão de criar esquema. Execute `node server/scripts/check-baileys-owner.js`. O teste cria e remove apenas o esquema descartável dele. Usa transporte simulado e verifica concorrência, perda de conexão, falta de resposta, perda da trava, leitura por novo processo Node, retenção e bloqueio de sessão inválida.

[Encerramento de deployments](https://docs.railway.com/deployments/deployment-teardown) · [Pré-deploy](https://docs.railway.com/deployments/pre-deploy-command) · [Rollback](https://docs.railway.com/deployments/deployment-actions)
