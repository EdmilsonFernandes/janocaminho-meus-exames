import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.janocaminho.drexame',
  appName: 'Meus Exames',
  webDir: 'www',
  android: {
    // Chamada REAL 23/10: sem isto o WebView BLOQUEIA o áudio do outro participante
    // até um gesto do usuário — o elemento <audio> remoto nasce depois do join
    // (sem clique) e a paciente ficava muda. Autoplay de mídia liberado no app.
    mediaPlaybackRequiresUserAction: false,
    // Android 15+ (targetSdk>=35) força edge-to-edge: sem isso o WebView desenha POR TRÁS da
    // status bar e da gesture bar (env(safe-area-inset-*) volta 0 no Android WebView → nada
    // compensa). 'auto' = Capacitor aplica margins no WebView só no 15+ (padrão do Capacitor
    // 7.x é 'disable', que só funcionava porque o template antigo optava-out via tema).
    // Padrão observado em apps nativos maduros (ex.: análise do APK Soufix/NativeScript,
    // que trata insets explicitamente no bottom nav). Android ≤14: sem mudança.
    adjustMarginsForEdgeToEdge: 'auto',
  },
  server: {
    androidScheme: 'https',
    // Em DEV, para apontar o app p/ o servidor de desenvolvimento (live reload no celular):
    //   descomente e ajuste para o IP da sua máquina na rede local (NÃO use em produção)
    // url: 'http://192.168.x.x:5173',
    // cleartext: true,
  },
  plugins: {
    Camera: {},
    // G5 — splash premium: overlay do Capacitor com fade-out (o theme estático do Android
    // continua no boot frio; o plugin pinta a transição suave pra primeira tela do webview).
    // 02/11: backgroundColor UNIFICADO com o theme (#20B2AA) — o antigo #031412 fazia o
    // "fundo preto desorientado" entre o splash nativo teal e o web. Arte = splash_art
    // (robô central transparente) com FIT_CENTER: nunca estica em tela nenhuma (o default
    // FIT_XY esticava a 320×480 full-screen — robô "desorientado" em telas 20:9).
    SplashScreen: {
      launchShowDuration: 900,
      launchAutoHide: true,
      fadeOutDuration: 350,
      showSpinner: false,
      backgroundColor: '#20B2AA',
      androidSplashResourceName: 'splash_blank', // liso: a cena animada (SplashIntro) faz a abertura
      androidScaleType: 'FIT_CENTER',
    },
  },
};

export default config;
