package com.emilijussileikis.larder.ocr

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class LarderOcrModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LarderOcr")

    AsyncFunction("recognizeTextAsync") { imageUri: String, promise: Promise ->
      val ctx = appContext.reactContext
      if (ctx == null) {
        promise.reject("E_NO_CONTEXT", "React context is not available", null)
        return@AsyncFunction
      }
      try {
        val uri = if (imageUri.startsWith("file://") || imageUri.startsWith("content://")) {
          Uri.parse(imageUri)
        } else {
          Uri.fromFile(File(imageUri))
        }
        val image = InputImage.fromFilePath(ctx, uri)
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        recognizer.process(image)
          .addOnSuccessListener { visionText ->
            val lines = mutableListOf<String>()
            for (block in visionText.textBlocks) {
              for (line in block.lines) {
                val cleaned = line.text.trim()
                if (cleaned.isNotEmpty()) {
                  lines.add(cleaned)
                }
              }
            }
            recognizer.close()
            promise.resolve(lines)
          }
          .addOnFailureListener { e ->
            recognizer.close()
            promise.reject("E_OCR_FAILED", e.message ?: "Failed to recognize text", e)
          }
      } catch (e: Exception) {
        promise.reject("E_OCR_INPUT", e.message ?: "Failed to load image for OCR", e)
      }
    }
  }
}
