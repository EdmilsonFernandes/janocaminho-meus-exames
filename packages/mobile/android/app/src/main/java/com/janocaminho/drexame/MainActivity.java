package com.janocaminho.drexame;

import android.os.Build;
import android.os.Bundle;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKeys;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;

import org.json.JSONObject;

// Google Sign-in nativo (Capgo social-login)
import android.content.Intent;
import ee.forgr.capacitor.social.login.GoogleProvider;
import ee.forgr.capacitor.social.login.ModifiedMainActivityForSocialLoginPlugin;
import ee.forgr.capacitor.social.login.SocialLoginPlugin;

public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin {

    private static final String SECURE_PREFS = "dx_secure_bio";
    private static final String BIO_EVENT = "dx:biometric-result";
    private static final String ACTION_OPEN_EMERGENCY = "com.janocaminho.drexame.OPEN_EMERGENCY";
    private boolean biometricBridgeInjected = false;
    // Health Connect (Activity Widget): bridge Kotlin window.DxHealth (mesmo padrão do DxBiometrics).
    private HealthBridge healthBridge;
    // "Compartilhar → Meus Exames" + "Adicionar ao calendário" (02/12/26): bridge Kotlin window.DxShare
    // e window.DxCalendar (SystemBridges.kt, mesmo padrão do DxBiometrics/DxHealth).
    private boolean systemBridgesInjected = false;
    // Atalho "Cartão de emergência" (long-press no ícone): pending até o WebView estar pronto.
    private boolean pendingEmergencyOpen = false;
    private final android.os.Handler uiHandler = new android.os.Handler(android.os.Looper.getMainLooper());

    /**
     * TECLADO x CAMPO DE TEXTO. No Android 15+ (tela de ponta a ponta) o teclado abre POR CIMA do
     * WebView em vez de encolher a janela: o campo do chat ficava escondido atrás dele. Aqui o app
     * avisa a página quanto do WebView o teclado está cobrindo (em px de CSS) pelo evento
     * "dx:ime"; a página abre espaço e rola até o campo (utils/keyboardGuard.ts). Em aparelhos
     * onde a janela JÁ encolhe, a página desconta esse encolhimento, então não conta em dobro.
     */
    private int lastImeCss = -1;
    private void watchKeyboard() {
        final android.view.View root = findViewById(android.R.id.content);
        if (root == null) return;
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            try {
                int ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                int bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom;
                float density = getResources().getDisplayMetrics().density;
                int css = Math.round(Math.max(0, ime - bars) / (density > 0 ? density : 1f));
                if (css != lastImeCss && getBridge() != null && getBridge().getWebView() != null) {
                    lastImeCss = css;
                    getBridge().getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('dx:ime',{detail:{height:" + css + "}}));", null);
                }
            } catch (Throwable t) {
                Log.w("DX_IME", "inset do teclado", t);
            }
            return ViewCompat.onApplyWindowInsets(v, insets);
        });
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            createNotificationChannel();
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao criar NotificationChannel", t);
        }
        try {
            paintWebViewBrandBg();
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao pintar fundo", t);
        }
        try {
            watchKeyboard();
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao observar o teclado", t);
        }
        try {
            healthBridge = new HealthBridge(this);
            healthBridge.ensureLauncher();
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao inicializar HealthBridge nativo", t);
        }
        try {
            injectHealthBridge();
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao injetar HealthBridge", t);
        }
        try {
            injectBiometricBridge();
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao injetar BiometricBridge", t);
        }
        try {
            injectSystemBridges();
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao injetar DxShare/DxCalendar", t);
        }
        try {
            // Arquivo recebido por "Compartilhar" com o app fechado: o intent chega aqui. (Com o app
            // aberto, chega no onNewIntent.) A página busca os arquivos quando estiver pronta.
            new ShareBridge(this).handle(getIntent());
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao receber arquivo compartilhado", t);
        }
        try {
            if (ACTION_OPEN_EMERGENCY.equals(getIntent() != null ? getIntent().getAction() : null)) {
                pendingEmergencyOpen = true;
                maybeOpenEmergency();
            }
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao processar atalho de emergência", t);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        try {
            // singleTask: se o app já está aberto, o atalho chega aqui (não no onCreate).
            if (intent != null && ACTION_OPEN_EMERGENCY.equals(intent.getAction())) {
                pendingEmergencyOpen = true;
                maybeOpenEmergency();
            }
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha em onNewIntent", t);
        }
        try {
            // Arquivo recebido por "Compartilhar" com o app já aberto (singleTask → onNewIntent).
            if (intent != null && ShareBridge.isShare(intent)) new ShareBridge(this).handle(intent);
        } catch (Throwable t) {
            Log.e("DX_BOOT", "Falha ao receber arquivo compartilhado (onNewIntent)", t);
        }
    }

    /** Injeta window.DxShare (arquivos de "Compartilhar") e window.DxCalendar (agenda do celular). */
    private void injectSystemBridges() {
        try {
            if (systemBridgesInjected || bridge == null || bridge.getWebView() == null) return;
            bridge.getWebView().addJavascriptInterface(new ShareBridge.DxShare(this), "DxShare");
            bridge.getWebView().addJavascriptInterface(new CalendarBridge(this), "DxCalendar");
            systemBridgesInjected = true;
        } catch (Throwable t) {
            Log.e("DX_BOOT", "injectSystemBridges falhou", t);
        }
    }

    /** Navega pro cartão de emergência assim que o bridge/WebView estiver pronto (retry leve). */
    private void maybeOpenEmergency() {
        if (!pendingEmergencyOpen) return;
        if (bridge == null || bridge.getWebView() == null) {
            uiHandler.postDelayed(this::maybeOpenEmergency, 400);
            return;
        }
        pendingEmergencyOpen = false;
        final WebView wv = bridge.getWebView();
        // 1,2s: dá tempo do React montar o router antes do hash change.
        uiHandler.postDelayed(() -> wv.evaluateJavascript(
            "if(location.hash.indexOf('#/emergencia')<0) location.hash='#/emergencia';", null), 1200);
    }

    /** Fundo do WebView na cor do splash nativo (#20B2AA): elimina o flash branco entre o
     *  SplashScreen do sistema e o primeiro paint do React (login/boot). */
    private void paintWebViewBrandBg() {
        if (bridge == null || bridge.getWebView() == null) return;
        try { bridge.getWebView().setBackgroundColor(android.graphics.Color.parseColor("#20B2AA")); }
        catch (Exception e) { Log.w("DX_UI", "WebView bg falhou", e); }
    }

    private void injectBiometricBridge() {
        try {
            if (biometricBridgeInjected || bridge == null || bridge.getWebView() == null) return;
            WebView webView = bridge.getWebView();
            webView.addJavascriptInterface(new BiometricBridge(), "DxBiometrics");
            biometricBridgeInjected = true;
        } catch (Throwable t) {
            Log.e("DX_BOOT", "injectBiometricBridge falhou", t);
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        try { injectHealthBridge(); } catch (Throwable t) { Log.e("DX_BOOT", "onStart injectHealthBridge falhou", t); }
        try { injectBiometricBridge(); } catch (Throwable t) { Log.e("DX_BOOT", "onStart injectBiometricBridge falhou", t); }
        try { injectSystemBridges(); } catch (Throwable t) { Log.e("DX_BOOT", "onStart injectSystemBridges falhou", t); }
    }

    /** Injeta o bridge de Health Connect (window.DxHealth) — passos/calorias/distância do widget. */
    private void injectHealthBridge() {
        try {
            if (healthBridge == null || bridge == null || bridge.getWebView() == null) return;
            bridge.getWebView().addJavascriptInterface(healthBridge, "DxHealth");
        } catch (Throwable t) {
            Log.e("DX_BOOT", "injectHealthBridge falhou", t);
        }
    }

    /** Avalia JS no WebView (o HealthBridge despacha CustomEvents por aqui). */
    public void evalJs(String script) {
        if (bridge == null || bridge.getWebView() == null) return;
        bridge.getWebView().evaluateJavascript(script, null);
    }

    // --- Google Sign-in nativo (Capgo social-login): repassa o resultado do seletor de conta ao plugin. ---
    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode >= GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MIN
            && requestCode < GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MAX) {
            if (bridge == null) return;
            PluginHandle handle = bridge.getPlugin("SocialLogin");
            if (handle == null) { Log.w("DX_SOCIAL", "SocialLogin plugin handle null"); return; }
            Plugin plugin = handle.getInstance();
            if (plugin instanceof SocialLoginPlugin) {
                ((SocialLoginPlugin) plugin).handleGoogleLoginIntent(requestCode, data);
            }
        }
    }

    // Exigido pela interface ModifiedMainActivityForSocialLoginPlugin (no-op — nunca chamado).
    @Override
    public void IHaveModifiedTheMainActivityForTheUseWithSocialLoginPlugin() { }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel("meus-exames", "Meus Exames", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Notificacoes de saude");
            channel.enableVibration(true);
            channel.enableLights(true);
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            manager.createNotificationChannel(channel);
        }
    }

    // --- Storage seguro (Keystore-backed) ---
    private SharedPreferences getSecurePrefs() {
        try {
            String masterKey = MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC);
            return EncryptedSharedPreferences.create(
                SECURE_PREFS, masterKey, this,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            );
        } catch (Exception e) {
            Log.w("DX_BIO", "Storage seguro falhou, usando fallback", e);
            return getSharedPreferences(SECURE_PREFS, MODE_PRIVATE);
        }
    }

    private boolean isBioAvailable() {
        try {
            int r = BiometricManager.from(this).canAuthenticate(
                BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL
            );
            return r == BiometricManager.BIOMETRIC_SUCCESS;
        } catch (Exception e) { return false; }
    }

    private void dispatchBioResult(String requestId, boolean success, String message) {
        if (bridge == null || bridge.getWebView() == null) return;
        try {
            JSONObject detail = new JSONObject();
            detail.put("requestId", requestId == null ? "" : requestId);
            detail.put("success", success);
            detail.put("message", message == null ? "" : message);
            String script = "window.dispatchEvent(new CustomEvent('" + BIO_EVENT + "',{detail:" + detail.toString() + "}));";
            bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(script, null));
        } catch (Exception e) { Log.w("DX_BIO", "Falha no dispatch", e); }
    }

    // --- Bridge injetado como window.DxBiometrics ---
    private class BiometricBridge {

        @JavascriptInterface
        public boolean isBiometricAvailable() { return isBioAvailable(); }

        // ID estável do aparelho (ANDROID_ID). Sobrevive a reinstalação do app (só muda em
        // factory reset). Usado no "1 bônus de boas-vindas por dispositivo" (anti-farm de créditos).
        @JavascriptInterface
        public String getDeviceId() {
            try { return android.provider.Settings.Secure.getString(getContentResolver(), android.provider.Settings.Secure.ANDROID_ID); }
            catch (Exception e) { return ""; }
        }

        @JavascriptInterface
        public boolean saveToken(String role, String token) {
            if (role == null || token == null || token.isEmpty()) return false;
            try { getSecurePrefs().edit().putString("bio_" + role, token).apply(); return true; }
            catch (Exception e) { Log.w("DX_BIO", "saveToken falhou", e); return false; }
        }

        @JavascriptInterface
        public String getToken(String role) {
            return getSecurePrefs().getString("bio_" + (role == null ? "patient" : role), "");
        }

        @JavascriptInterface
        public boolean hasToken(String role) {
            String t = getToken(role);
            return t != null && !t.isEmpty();
        }

        @JavascriptInterface
        public boolean clearToken(String role) {
            try { getSecurePrefs().edit().remove("bio_" + (role == null ? "patient" : role)).apply(); return true; }
            catch (Exception e) { return false; }
        }

        @JavascriptInterface
        public void authenticate(String requestId, String title, String subtitle) {
            runOnUiThread(() -> {
                if (!isBioAvailable()) {
                    dispatchBioResult(requestId, false, "Biometria nao disponivel neste aparelho.");
                    return;
                }
                BiometricPrompt prompt = new BiometricPrompt(
                    MainActivity.this,
                    ContextCompat.getMainExecutor(MainActivity.this),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            super.onAuthenticationSucceeded(result);
                            dispatchBioResult(requestId, true, "");
                        }
                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            super.onAuthenticationError(errorCode, errString);
                            dispatchBioResult(requestId, false, errString == null ? "" : errString.toString());
                        }
                    }
                );
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title == null || title.isEmpty() ? "Meus Exames" : title)
                    .setSubtitle(subtitle == null || subtitle.isEmpty() ? "Confirme sua identidade" : subtitle)
                    .setAllowedAuthenticators(
                        BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                    )
                    .build();
                prompt.authenticate(info);
            });
        }
    }
}
