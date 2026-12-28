package com.yd.githubprofiles.data.remote

import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory

/** 创建 Retrofit 客户端；baseUrl 统一补齐结尾斜杠。 */
object ApiClient {
  private val json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
  }

  fun create(baseUrl: String): ProfileApi {
    val normalized = if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/"
    val httpClient = OkHttpClient.Builder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(15, TimeUnit.SECONDS)
      .writeTimeout(15, TimeUnit.SECONDS)
      .build()
    return Retrofit.Builder()
      .baseUrl(normalized)
      .client(httpClient)
      .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
      .build()
      .create(ProfileApi::class.java)
  }
}
