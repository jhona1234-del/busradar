window.BUSRADAR_CHANGELOG = [
  {
    "version": "2.7.2",
    "date": "Dez/2026",
    "notes": [
      "Aba inferior permanece fechada ao selecionar paradas, ônibus, trens ou traçar linhas (exibindo um resumo discreto na barra inferior).",
      "Novo botão ⭐ Salvos no mapa e abas (⭐ Salvos / 🚌 Ônibus / 📋 Linhas) no Acesso Rápido para localizar paradas salvas, linhas salvas e ônibus ao vivo em 1 toque.",
      "Corrigido disparo precoce do alarme de ônibus e embarque: agora mede a distância real até você ou sua parada, filtra horários tabelados ('SAÍDA') e avisa por padrão com ≤ 2 min (com ajuste rápido 1m / 2m / 3m / 5m no banner)."
    ]
  },
  {
    "version": "2.7.1",
    "date": "Dez/2026",
    "notes": [
      "Lupa no topo para busca rápida de linhas (por número ou nome) e endereços no mapa, com traçado ou horários em 1 toque.",
      "Quadro de Horários oficial da SIU (Dia Útil, Sábado e Domingo por sentido), destacando automaticamente as próximas saídas.",
      "Alarmes de embarque (na parada) e desembarque (por GPS na timeline do ônibus) com notificação nativa Android, som e vibração.",
      "Modo Casa / Trabalho multi-linha na aba Salvos: configure sua parada e várias linhas juntas (ex: 5103, 5106) para ver na hora qual chega primeiro.",
      "Selo de sinal GPS ao vivo (ou idade do sinal/tabela) nos ônibus e previsões, além de Modo Noturno opcional para o mapa em Sobre."
    ]
  },
  {
    "version": "2.7.0",
    "date": "Dez/2026",
    "notes": [
      "Casca Android completamente limpa (removidas permissões de instalação de APK e serviço em 2º plano que acionavam falso positivo no Google Play Protect).",
      "Novo motor de Atualização Instantânea OTA (web-bundle.zip verificado por SHA-256): futuras versões baixam em segundos e aplicam internamente sem instalar APK.",
      "WebView seguro servido via origem HTTPS local (sem permissões inseguras de file://) e suporte nativo a Notificações Android com vibração para os alertas de ônibus."
    ]
  },
  {
    "version": "2.6.2",
    "date": "Dez/2026",
    "notes": [
      "Zoom do mapa reescrito: pinça contínua e suave ancorada nos dedos (60fps), zoom no ponteiro do mouse, duplo toque para aproximar e transição de tiles sem piscada branca.",
      "Corrigido bug de HTML na aba Parada que ocultava o conteúdo das abas Ônibus e Salvos (paradas e linhas salvas).",
      "Paradas laranjas ao centro da tela ficam discretas quando há uma linha ou ônibus selecionado, igual aos demais ônibus.",
      "Removido o botão 'Traçados na Tela' e simplificado o status do GPS para um ícone discreto com LED no topo."
    ]
  },
  {
    "version": "2.6.1",
    "date": "Dez/2026",
    "notes": [
      "Atualizador nativo reescrito estilo Morphe/Metrolist, sem depender do Shizuku e sem configurações extras.",
      "Busca automática por atualizações ao abrir, ao voltar ao app e a cada ~6h em 2º plano (mesmo fechado).",
      "Download em 2º plano e instalação silenciosa pelo instalador nativo do Android quando você sai do app.",
      "Tela 'O que há de novo' após cada atualização e histórico completo de versões em Sobre.",
      "Log unificado (nativo + app) com opções para salvar .log em pasta escolhida ou compartilhar."
    ]
  },
  {
    "version": "2.6.0",
    "date": "Dez/2026",
    "notes": [
      "Ônibus de Canoas e Porto Alegre em tempo real (SIU).",
      "Até 10 paradas laranjas exibidas próximas ao centro da tela ao navegar no mapa.",
      "Toque na parada mostra sentido, linhas por ordem de chegada, traçado da linha e tempo do próximo ônibus.",
      "Traçados reais de ida/volta com destaque para o ônibus/linha selecionado e atenuação dos demais.",
      "Memória contínua de frota sem piscar e paradas/linhas favoritas com previsões ao vivo.",
      "Planejamento de trajeto Origem/Destino com botão IR.",
      "Trensurb no mapa (com ativação/desativação direta em Sobre).",
      "Abertura direta no GPS atual com painel inferior minimizado.",
      "Mapa OpenStreetMap e Modo Desenvolvedor com zoom aplicado e logs."
    ]
  }
];
