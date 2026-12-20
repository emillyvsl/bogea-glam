# Operação da sessão do WhatsApp

## Primeiro deploy

1. Preserve o mesmo banco e o mesmo valor de BAILEYS_AUTH_ENCRYPTION_KEY. Não gere outra chave. Faça backup seguro do banco antes da publicação.
2. Use uma réplica do backend e uma conexão PostgreSQL direta em DATABASE_URL. A trava de sessão exige afinidade com a mesma conexão e não funciona com um pool em modo transação. A API usa uma conexão adicional. Processos que apontam para bancos diferentes não compartilham a trava.
3. Gere o Prisma no build e aplique `npm run db:deploy` antes de iniciar a nova API. A migração 202612200001_baileys_events só cria a tabela do histórico.
4. Na primeira transição, configure BAILEYS_AUTO_RESUME=false **no mesmo deploy da versão nova**. Aguarde a saída de todas as instâncias antigas antes de usar Conectar WhatsApp. A versão antiga ignora a trava. Alternativamente, em janela de manutenção, encerre a versão antiga antes de iniciar a nova. Não clique em Desconectar para fazer deploy.
5. Para restaurar sem autorizar pareamento, após a saída da versão antiga remova BAILEYS_AUTO_RESUME=false e reinicie a nova versão. A retomada automática só utiliza credenciais vinculadas. O botão Conectar autoriza o pareamento se não houver vínculo. Acompanhe o histórico na aba WhatsApp.
6. Nos próximos deploys, preserve a configuração e conceda tempo de encerramento à API para finalizar envios e gravações. SIGTERM e SIGINT encerram o transporte sem logout. Não publique a versão antiga simultaneamente em um rollback.

## Diagnóstico

- A trava PostgreSQL (5241, 7001) pertence ao processo que controla a sessão. Se ele perder a conexão da trava, a API interrompe o transporte local. Verifique o banco antes de tentar novamente. A interface mostra o estado do processo atendendo à requisição.
- Uma queda temporária permite oito novas tentativas após 2, 4, 8, 16, 32, 60, 60 e 60 segundos. A contagem só zera após dois minutos estáveis ou nova ação manual. Uma instância que não consegue obter a trava não abre o WhatsApp.
- 401, 411 e 500 suspendem a retomada, inclusive após reinício. O painel mantém a sessão inválida para análise. Confira a chave, o banco e os dispositivos vinculados. Uma falha de leitura não prova que a sessão foi revogada. Depois de corrigir a configuração, o administrador pode escolher Testar sessão salva. Essa ação não autoriza pareamento. O botão Desconectar, restrito ao administrador e com confirmação, apaga as credenciais e exige autorização para novo pareamento.
- 440 indica conexão substituída. Confira processos concorrentes. 403 indica recusa. Ambos suspendem as tentativas automáticas.
- A tela administrativa mostra os últimos 30 eventos. O banco conserva o histórico. Os contadores do processo reiniciam com a API. Os eventos registram as diferenças desde o último evento ou resumo por minuto. Bad MAC indica falha de verificação de mensagem e não equivale a uma desconexão. Nenhum QR, telefone ou conteúdo é incluído nesses eventos.
- Se o banco estiver indisponível, consulte também o log de execução do Railway. O histórico no banco depende da disponibilidade dele. A fila mantém os envios interrompidos antes da tentativa de envio. Resultados inconclusivos precisam de conferência manual para evitar duplicação.
