package com.minkwungne.passvisor

import android.app.assist.AssistStructure
import android.os.Build
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId
import androidx.annotation.RequiresApi

data class ParsedAutofillRequest(
  val usernameId: AutofillId?,
  val passwordId: AutofillId?,
  val usernameValue: String? = null,
  val passwordValue: String? = null,
  val webDomain: String?,
  val webScheme: String?,
  val packageName: String?
)

@RequiresApi(Build.VERSION_CODES.O)
object AutofillStructureParser {
  fun parse(structure: AssistStructure): ParsedAutofillRequest {
    var usernameId: AutofillId? = null
    var passwordId: AutofillId? = null
    var usernameValue: String? = null
    var passwordValue: String? = null
    var webDomain: String? = null
    var webScheme: String? = null
    val fallbackPackage = structure.activityComponent?.packageName
    var detectedPackage: String? = fallbackPackage

    for (i in 0 until structure.windowNodeCount) {
      val windowNode = structure.getWindowNodeAt(i)
      val root = windowNode.rootViewNode ?: continue
      val holder = MutableParsedHolder()
      traverseNode(root, holder)
      if (usernameId == null) {
        usernameId = holder.usernameId
        usernameValue = holder.usernameValue
      }
      if (passwordId == null) {
        passwordId = holder.passwordId
        passwordValue = holder.passwordValue
      }
      if (webDomain.isNullOrBlank() && !holder.webDomain.isNullOrBlank()) {
        webDomain = holder.webDomain
      }
      if (webScheme.isNullOrBlank() && !holder.webScheme.isNullOrBlank()) {
        webScheme = holder.webScheme
      }
      if (!holder.nodePackage.isNullOrBlank() && detectedPackage.isNullOrBlank()) {
        detectedPackage = holder.nodePackage
      }
    }

    return ParsedAutofillRequest(
      usernameId = usernameId,
      passwordId = passwordId,
      usernameValue = usernameValue,
      passwordValue = passwordValue,
      webDomain = webDomain,
      webScheme = webScheme,
      packageName = detectedPackage
    )
  }

  private class MutableParsedHolder {
    var usernameId: AutofillId? = null
    var passwordId: AutofillId? = null
    var usernameValue: String? = null
    var passwordValue: String? = null
    var webDomain: String? = null
    var webScheme: String? = null
    var nodePackage: String? = null
  }

  private fun extractTextValue(node: AssistStructure.ViewNode): String? {
    val afVal = node.autofillValue
    if (afVal != null && afVal.isText) {
      val text = afVal.textValue?.toString()
      if (!text.isNullOrEmpty()) return text
    }
    return node.text?.toString()?.takeIf { it.isNotEmpty() }
  }

  private fun traverseNode(node: AssistStructure.ViewNode, holder: MutableParsedHolder) {
    if (holder.webDomain.isNullOrBlank()) {
      val domain = node.webDomain
      if (!domain.isNullOrBlank()) {
        holder.webDomain = domain
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && holder.webScheme.isNullOrBlank()) {
      val scheme = node.webScheme
      if (!scheme.isNullOrBlank()) {
        holder.webScheme = scheme
      }
    }
    if (holder.nodePackage.isNullOrBlank() && !node.idPackage.isNullOrBlank()) {
      holder.nodePackage = node.idPackage
    }

    val autofillId = node.autofillId
    if (autofillId != null) {
      classifyNode(node, autofillId, holder)
    }

    for (i in 0 until node.childCount) {
      traverseNode(node.getChildAt(i), holder)
    }
  }

  private fun classifyNode(
    node: AssistStructure.ViewNode,
    id: AutofillId,
    holder: MutableParsedHolder
  ) {
    val hints = node.autofillHints
    if (hints != null) {
      for (hint in hints) {
        when (hint.lowercase()) {
          View.AUTOFILL_HINT_PASSWORD -> {
            if (holder.passwordId == null) {
              holder.passwordId = id
              holder.passwordValue = extractTextValue(node)
            }
            return
          }
          View.AUTOFILL_HINT_USERNAME,
          View.AUTOFILL_HINT_EMAIL_ADDRESS -> {
            if (holder.usernameId == null) {
              holder.usernameId = id
              holder.usernameValue = extractTextValue(node)
            }
            return
          }
        }
      }
    }

    val htmlType = node.htmlInfo?.attributes
      ?.firstOrNull { it.first.equals("type", ignoreCase = true) }
      ?.second
      ?.lowercase()
    val htmlAuto = node.htmlInfo?.attributes
      ?.firstOrNull { it.first.equals("autocomplete", ignoreCase = true) }
      ?.second
      ?.lowercase()

    if (htmlType == "password" || htmlAuto == "current-password" || htmlAuto == "new-password") {
      if (holder.passwordId == null) {
        holder.passwordId = id
        holder.passwordValue = extractTextValue(node)
      }
      return
    }
    if (htmlType == "email" || htmlAuto == "username" || htmlAuto == "email") {
      if (holder.usernameId == null) {
        holder.usernameId = id
        holder.usernameValue = extractTextValue(node)
      }
      return
    }

    val isEditableText =
      node.autofillType == View.AUTOFILL_TYPE_TEXT ||
        node.className?.contains("EditText", ignoreCase = true) == true
    if (!isEditableText) return

    val inputType = node.inputType
    val variation = inputType and InputType.TYPE_MASK_VARIATION
    val inputClass = inputType and InputType.TYPE_MASK_CLASS
    val isPasswordType =
      inputClass == InputType.TYPE_CLASS_TEXT &&
        (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
          variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD ||
          variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)

    if (isPasswordType) {
      if (holder.passwordId == null) {
        holder.passwordId = id
        holder.passwordValue = extractTextValue(node)
      }
      return
    }

    val isEmailType =
      inputClass == InputType.TYPE_CLASS_TEXT &&
        (variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS ||
          variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS)
    if (isEmailType) {
      if (holder.usernameId == null) {
        holder.usernameId = id
        holder.usernameValue = extractTextValue(node)
      }
      return
    }

    val clue = listOfNotNull(node.idEntry, node.hint)
      .joinToString(" ")
      .lowercase()
    if (clue.contains("pass") || clue.contains("pwd") || clue.contains("mật khẩu")) {
      if (holder.passwordId == null) holder.passwordId = id
    } else if (
      clue.contains("user") ||
      clue.contains("email") ||
      clue.contains("login") ||
      clue.contains("account") ||
      clue.contains("tài khoản") ||
      clue.contains("đăng nhập")
    ) {
      if (holder.usernameId == null) holder.usernameId = id
    }
  }
}
