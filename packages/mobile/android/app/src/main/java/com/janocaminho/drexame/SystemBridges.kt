package com.janocaminho.drexame

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.CalendarContract
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.JavascriptInterface
import androidx.core.content.IntentCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/**
 * ShareBridge — "Compartilhar → Meus Exames" (Android, 02/12/26).
 *
 * Quem recebe o PDF do exame no WhatsApp tocava em "Compartilhar" e o Meus Exames não aparecia na
 * folha: tinha que baixar, abrir o app e achar o arquivo em "Arquivos". Agora o manifest aceita
 * SEND/SEND_MULTIPLE de PDF e imagem, e este bridge entrega o arquivo à tela de envio.
 *
 * Padrão da casa (idêntico ao DxBiometrics/DxHealth): injetado no WebView como `window.DxShare`.
 * O fluxo é PUXADO pela página, não empurrado — na partida fria o WebView ainda nem existe quando
 * o intent chega, então:
 *   1. o MainActivity chama handle() no onCreate e no onNewIntent;
 *   2. os arquivos são copiados para a pasta privada e anotados em SharedPreferences;
 *   3. a página ouve `dx:shared-files` e chama takePending() (também 1x ao iniciar).
 *
 * Privacidade: nada do conteúdo ou do nome do arquivo vai para o log — só a contagem e a classe do erro.
 * Contrato web: packages/web/src/utils/shareTarget.ts
 */
class ShareBridge(private val activity: MainActivity) {

    companion object {
        private const val TAG = "DX_SHARE"
        private const val PREFS = "dx_shared"
        private const val PENDING = "pending"
        private const val DIR = "shared"
        /** O app aceita até 32 MB por arquivo (MAX_BYTES do ExamCreate); 1 MB de folga. */
        private const val MAX_BYTES: Long = 33L * 1024 * 1024
        /** Cópias que a página não buscou (app morto antes) saem sozinhas depois de um dia. */
        private const val STALE_MS: Long = 24L * 60 * 60 * 1000
        private val EXT_BY_MIME = mapOf(
            "application/pdf" to "pdf", "image/jpeg" to "jpg", "image/png" to "png", "image/webp" to "webp",
        )
        private val MIME_BY_EXT = mapOf(
            "pdf" to "application/pdf", "jpg" to "image/jpeg", "jpeg" to "image/jpeg",
            "png" to "image/png", "webp" to "image/webp",
        )

        /** O intent é compartilhamento de arquivo (SEND / SEND_MULTIPLE)? (estático também para o Java da MainActivity.) */
        @JvmStatic
        fun isShare(intent: Intent?): Boolean {
            val a = intent?.action ?: return false
            return a == Intent.ACTION_SEND || a == Intent.ACTION_SEND_MULTIPLE
        }
    }

    private class TooLarge : Exception()

    /**
     * Copia os arquivos do intent para a pasta privada e avisa a página. NUNCA lança: um
     * compartilhamento malformado vindo de outro app não pode derrubar a abertura do nosso.
     */
    fun handle(intent: Intent?) {
        val i = intent ?: return
        if (!isShare(i)) return
        // Fora da linha de UI: copiar um PDF de 20 MB travaria a abertura do app.
        Thread({
            try {
                val files = copyToCache(i)
                if (files.length() > 0) {
                    remember(files)
                    activity.runOnUiThread {
                        activity.evalJs("try{window.dispatchEvent(new Event('dx:shared-files'))}catch(e){}")
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "falha ao receber arquivos compartilhados: ${t.javaClass.simpleName}")
            }
        }, "dx-share").start()
    }

    private fun copyToCache(intent: Intent): JSONArray {
        val uris = ArrayList<Uri>()
        IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { uris.add(it) }
        IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            ?.forEach { if (!uris.contains(it)) uris.add(it) }
        val clip = intent.clipData
        if (clip != null) {
            for (k in 0 until clip.itemCount) clip.getItemAt(k).uri?.let { if (!uris.contains(it)) uris.add(it) }
        }
        val out = JSONArray()
        if (uris.size == 0) return out
        val dir = File(activity.cacheDir, DIR)
        if (!dir.exists() && !dir.mkdirs()) return out
        cleanStale(dir)
        val resolver = activity.contentResolver
        val stamp = System.currentTimeMillis()
        uris.forEachIndexed { index, uri ->
            try {
                val mime = intent.type?.takeIf { it.isNotEmpty() } ?: resolver.getType(uri)
                out.put(copyOne(resolver, dir, uri, mime, "${stamp}_$index"))
            } catch (e: TooLarge) {
                Log.w(TAG, "arquivo acima do limite ignorado")
            } catch (t: Throwable) {
                Log.w(TAG, "arquivo $index ignorado: ${t.javaClass.simpleName}")
            }
        }
        return out
    }

    private fun copyOne(resolver: android.content.ContentResolver, dir: File, uri: Uri, mime: String?, base: String): JSONObject {
        val name = displayName(resolver, uri)
        // Extensão do nome; sem nome (alguns apps não informam) usa o tipo MIME do intent.
        val ext = extOf(name) ?: mime?.lowercase()?.let { EXT_BY_MIME[it] } ?: throw IllegalArgumentException("tipo")
        val type = MIME_BY_EXT[ext] ?: throw IllegalArgumentException("tipo")
        val dest = File(dir, "$base.$ext")
        try {
            val input = resolver.openInputStream(uri) ?: throw IllegalStateException("stream nulo")
            input.use { source ->
                FileOutputStream(dest).use { sink ->
                    val buf = ByteArray(64 * 1024)
                    var total = 0L
                    while (true) {
                        val n = source.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > MAX_BYTES) throw TooLarge()
                        sink.write(buf, 0, n)
                    }
                }
            }
            return JSONObject()
                .put("path", dest.absolutePath)
                .put("name", name ?: "$base.$ext")
                .put("type", type)
                .put("size", dest.length())
        } catch (t: Throwable) {
            dest.delete()
            throw t
        }
    }

    /** Nome que o WhatsApp/Arquivos mostra para o arquivo. */
    private fun displayName(resolver: android.content.ContentResolver, uri: Uri): String? = try {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }
    } catch (e: Throwable) {
        null
    }

    private fun extOf(name: String?): String? {
        val ext = name?.substringAfterLast('.', "")?.lowercase() ?: return null
        return if (ext.isNotEmpty() && ext.length <= 5 && ext.all { it.isLetterOrDigit() }) ext else null
    }

    private fun cleanStale(dir: File) {
        try {
            val cutoff = System.currentTimeMillis() - STALE_MS
            dir.listFiles()?.forEach { if (it.isFile && it.lastModified() < cutoff) it.delete() }
        } catch (e: Throwable) { /* limpeza é best-effort */ }
    }

    /** Anota os arquivos como pendentes (acumula com os que a página ainda não buscou). */
    private fun remember(files: JSONArray) {
        val sp = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val all = JSONArray()
        try {
            val prev = JSONArray(sp.getString(PENDING, "[]") ?: "[]")
            for (k in 0 until prev.length()) all.put(prev.get(k))
        } catch (e: Throwable) { /* pendente anterior ilegível: começa limpo */ }
        for (k in 0 until files.length()) all.put(files.get(k))
        sp.edit().putString(PENDING, all.toString()).apply()
    }

    /** Injetado no WebView como `window.DxShare`. */
    class DxShare(private val activity: MainActivity) {
        /** JSON dos arquivos pendentes [{path,name,type,size}] — ou "". Limpa a lista (cada arquivo é entregue 1x). */
        @JavascriptInterface
        fun takePending(): String = try {
            val sp = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val v = sp.getString(PENDING, "") ?: ""
            sp.edit().remove(PENDING).apply()
            v
        } catch (e: Throwable) {
            ""
        }
    }
}

/**
 * CalendarBridge — "Adicionar ao calendário" (Android, 02/12/26).
 *
 * Abre o app de agenda do aparelho (Google, Samsung, Xiaomi…) com o evento já preenchido; a
 * pessoa só confirma. Sem pedir permissão de agenda (o INSERT delega ao app de agenda), sem API
 * paga e funciona offline — o celular avisa sozinho, mesmo se o Meus Exames for desinstalado.
 *
 * Injetado como `window.DxCalendar`. Contrato web: packages/web/src/utils/addToCalendar.ts
 *   isAvailable()               -> "1" quando existe app de agenda que aceite o evento, senão ""
 *   createEventWithPrompt(json) -> {"ok":true} | {"ok":false,"reason":"no_calendar_app"|"invalid_start"|"error"}
 * json: { title, begin (ms epoch), end (ms), allDay, notes, location, alerts: [minutos antes] }
 */
class CalendarBridge(private val activity: MainActivity) {

    companion object {
        private const val TAG = "DX_CALENDAR"
        /** Quanto tempo vale a trégua da biometria depois de abrir a agenda (ver createEventWithPrompt). */
        private const val NATIVE_INTENT_GRACE_MS = 2L * 60 * 1000
        /** Nome da coluna de local do evento (o valor de CalendarContract.EventsColumns.EVENT_LOCATION). */
        private const val EVENT_LOCATION = "eventLocation"
    }

    private fun insertIntent(): Intent =
        Intent(Intent.ACTION_INSERT).setData(CalendarContract.Events.CONTENT_URI)

    @JavascriptInterface
    fun isAvailable(): String = try {
        if (activity.packageManager.resolveActivity(insertIntent(), 0) != null) "1" else ""
    } catch (t: Throwable) {
        ""
    }

    @JavascriptInterface
    fun createEventWithPrompt(json: String?): String {
        return try {
            val o = JSONObject(json ?: "{}")
            val intent = activity.packageManager.resolveActivity(insertIntent(), 0)?.let { insertIntent() }
                ?: return """{"ok":false,"reason":"no_calendar_app"}"""
            val begin = o.optLong("begin", 0L)
            if (begin <= 0L) return """{"ok":false,"reason":"invalid_start"}"""
            intent.putExtra(CalendarContract.Events.TITLE, o.optString("title", ""))
                .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin)
                .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, maxOf(begin, o.optLong("end", begin)))
                .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, o.optBoolean("allDay", false))
            o.optString("notes", "").takeIf { it.isNotEmpty() }?.let { intent.putExtra(CalendarContract.Events.DESCRIPTION, it) }
            // Local do evento: a constante oficial (EVENT_LOCATION = "eventLocation") mora numa interface
            // que o Kotlin não enxerga a partir daqui — por isso o nome da coluna escrito por extenso.
            o.optString("location", "").takeIf { it.isNotEmpty() }?.let { intent.putExtra(EVENT_LOCATION, it) }
            // O app de agenda (AOSP, Google, Samsung) lê UM lembrete por estes extras.
            o.optJSONArray("alerts")?.takeIf { it.length() > 0 }?.let { alerts ->
                intent.putExtra(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT)
                intent.putExtra(CalendarContract.Reminders.MINUTES, alerts.optInt(0, 60))
            }
            activity.runOnUiThread {
                try {
                    // Volta do app de agenda sem travar com biometria (mesma trégua de 1 resume do Health Connect).
                    activity.evalJs("try{window.__dxNativeIntent=true}catch(e){}")
                    activity.startActivity(intent)
                    // A trégua é de UM retorno. Se a pessoa não voltar em 2 min, ela expira: o retorno
                    // volta a pedir a biometria como qualquer outro (mais seguro ficar de fora).
                    activity.getWindow().decorView.postDelayed(
                        Runnable { activity.evalJs("try{window.__dxNativeIntent=false}catch(e){}") },
                        NATIVE_INTENT_GRACE_MS,
                    )
                } catch (t: Throwable) {
                    // A agenda não abriu: a trégua não pode sobrar para o próximo retorno.
                    activity.evalJs("try{window.__dxNativeIntent=false}catch(e){}")
                    Log.w(TAG, "agenda não abriu: ${t.javaClass.simpleName}")
                }
            }
            """{"ok":true}"""
        } catch (t: Throwable) {
            Log.w(TAG, "createEventWithPrompt falhou: ${t.javaClass.simpleName}")
            """{"ok":false,"reason":"error"}"""
        }
    }
}
