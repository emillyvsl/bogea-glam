# Baileys no Railway

## Terceira etapa — portão de homologação da 7.2.4

**PENDENTE. Publicação bloqueada.** Esta seção prevalece sobre os planos anteriores. Os 114 testes locais e a integração PostgreSQL isolada passaram. Ainda faltam migração real, entrega nos dois sentidos, estabilidade de 48 a 72 horas e retorno controlado. A branch test/baileys-upgrade fica em .baileys-upgrade. A baseline fix/baileys-sessoes permanece em .baileys-work, SHA 0b7e4e4f5900c7a122e27efd3d87d2ae7a8bd48d. Não conectar as duas versões ao mesmo tempo.

### Preparar o laboratório

1. Providenciar conta WhatsApp, dispositivo e destinatário autorizados exclusivamente para homologação. Usar dois worktrees com instalações próprias e um PostgreSQL local exclusivo. Criar o banco baileys_homologacao e restringir acesso ao operador. Não copiar dados, arquivos .env, chaves ou sessões do cliente. Não configurar integrações de cobrança, calendário ou e-mail reais.
2. Conferir cada SHA, versão de Node, npm e dependência instalada. Em cada server, instalar pelo lock, gerar o cliente Prisma e executar a regressão. Conferir o destino antes de aplicar migrações existentes ao banco descartável. Não há alteração de schema nesta etapa. Manter a tabela de operações introduzida antes da atualização.
3. Configurar DATABASE_URL local com host 127.0.0.1 e caminho /baileys_homologacao sem parâmetros. Usar WHATSAPP_PROVIDER=baileys, BAILEYS_AUTH_ENCRYPTION_KEY exclusiva e estável, APP_ORIGIN de homologação, BAILEYS_AUTO_RESUME=true e os controles já existentes de digitação e lembretes. Guardar a chave em cofre separado. Não registrar a URL. BAILEYS_SOAK_HOURS é exclusiva do monitor local e aceita inteiros de 48 a 72. Nenhuma variável nova obrigatória no Railway.

### Passagem real entre versões

1. Iniciar somente a rc14 em homologação. Vincular a conta de teste pelo painel, confirmar recebimento e resposta com um destinatário autorizado e aguardar gravações. Registrar horário, contagens e recibos, sem dados pessoais. Testar contato por telefone e verificar a resolução PN/LID. Distinguir recibo do servidor, entrega e leitura quando habilitada.
2. Encerrar pelo supervisor com SIGTERM e aguardar o fim do processo. Em Windows, usar SIGINT no console quando SIGTERM não for suportado e documentar a diferença. Nunca usar a remoção de vínculo. Em PostgreSQL local verificar que a consulta abaixo retorna zero. Não iniciar outra versão enquanto houver dono.

    SELECT count(*) FROM pg_locks
    WHERE locktype='advisory' AND classid=5241 AND objid=7001 AND objsubid=2 AND granted;

3. Fazer backup consistente do banco de homologação com acesso restrito, criptografia em repouso e chave separada. Validar o inventário do backup sem imprimir conteúdo. Marcar horário e SHA. Não iniciar outro socket sobre cópia ou restaurar estado antigo para voltar de versão.
4. Iniciar somente a 7.2.4 no mesmo banco e com a mesma chave de teste. Se solicitar QR, interromper o ensaio, preservar o estado e registrar falha de migração. Confirmar posse única, conexão, gravação, entrada no dispositivo, saída e recibos. Testar uma mensagem offline e comparar a fila antes e depois. Reiniciar ordenadamente e repetir. Simular queda breve da rede no laboratório e confirmar retomada sem pareamento ou duplicação.
5. Com a versão nova parada e a trava livre, iniciar a rc14 uma vez sobre o estado **atualizado** do laboratório. Conferir restauração, envio, recebimento, confirmação, persistência, nova inicialização e retomada. Não remover registros de message-secret. Se a versão antiga falhar, interromper sem logout. Mesmo se passar, avaliar os riscos de segurança da rc14 antes de cogitar retorno. Parar a rc14, confirmar liberação e reabrir a 7.2.4 para o período contínuo.

### Monitor local e ensaio contínuo

No servidor isolado da 7.2.4, com as variáveis de laboratório já configuradas, usar este comando PowerShell **em vez do start normal**, sem outro worker.

    $env:BAILEYS_SOAK_HOURS='72'
    node --import ./scripts/baileys-soak.js ./src/index.js

O preload usa o mesmo singleton do backend. Não cria socket ou tráfego de teste por conta própria. Valida o nome do banco e o host local, mas o operador ainda precisa garantir que não há túnel para produção. O teste automatizado cobriu o bloqueio de outro banco e a inicialização do monitor sem API. A amostragem prolongada não foi executada.

Coletar as linhas [baileys-soak] e os resumos [baileys] em armazenamento privado. Cada minuto o monitor registra CPU do processo em percentual de um núcleo, RSS, atraso máximo do event loop, tamanho do banco, fila, operações incertas e indicadores de conexão. Usar interval nos resumos para erros por janela, envelopes, IDs únicos e retries. Não interpretar redução dos antigos logs de Bad MAC como prova de resolução. A biblioteca passou a emitir erros estruturados. Um gap invalida a cobertura daquele período. samplingEnded informa o fim da amostragem, sem desligar a API nem aprovar o ensaio. Se o processo reiniciar, registrar a interrupção e reiniciar o período de observação contínua.

Seguir a coleta detalhada abaixo. Usar pelo menos 48 horas, preferencialmente 72. Programar poucos testes manuais autorizados no início, após os incidentes controlados e a cada 12 horas. Registrar sequência de controle, direção, intervenção, duplicação, confirmação e leitura disponível. Não enviar tráfego para manter a conexão. Incluir ao menos duas passagens pelo horário do incidente em Rio Branco. Não aprovar com tempestades, duplicidade, perda de estado, intervenção imprevista, indisponibilidade sem recuperação, crescimento inexplicado ou rollback sem validação.

### Publicação e reversão condicionais

Somente após aceite e autorização, usar uma réplica sempre ativa com conexão PostgreSQL direta, sem pool por transação, healthcheck /api/health independente, Node suportado e testado, sobreposição zero e drenagem de 120 s. Confirmar SHA e versão efetivos. Aplicar o fluxo pausado descrito abaixo e observar os logs por 72 horas. Não publicar serviços paralelos apontando à mesma sessão.

**PENDENTE de prova de retorno.** A ação segura em regressão é interromper novas tentativas com BAILEYS_AUTO_RESUME=false na imagem compatível, drenar, verificar a trava e manter o banco no estado mais recente. Priorizar uma correção na linha 7.2.4 ou uma imagem pausada já validada. Não reverter automaticamente para a rc14, restaurar um snapshot antigo de chaves, excluir tabelas ou reenviar resultados incertos. O risco inclui regressão de segurança, perda de contadores, registros não compreendidos e mensagens pendentes. Um retorno à rc14 exige o ensaio bidirecional aprovado, avaliação de segurança e autorização específica.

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
