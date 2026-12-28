package com.yd.githubprofiles.data.repository

import com.yd.githubprofiles.BuildConfig
import com.yd.githubprofiles.data.model.ApiErrorBody
import com.yd.githubprofiles.data.model.Profile
import com.yd.githubprofiles.data.remote.ApiClient
import com.yd.githubprofiles.data.remote.ProfileApi
import java.io.IOException
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.serialization.json.Json
import retrofit2.HttpException

/** 仓储层对外接口，便于 ViewModel 测试注入假实现。 */
interface ProfileRepository {
  suspend fun getProfiles(): Result<List<Profile>>
}

/** 将非 2xx、网络与解析异常统一转换为中文可读消息的失败结果。 */
class NetworkProfileRepository(private val api: ProfileApi) : ProfileRepository {
  private val errorJson = Json { ignoreUnknownKeys = true }

  override suspend fun getProfiles(): Result<List<Profile>> = try {
    Result.success(api.getProfiles().items)
  } catch (error: CancellationException) {
    throw error
  } catch (error: HttpException) {
    Result.failure(ProfileLoadException(httpErrorMessage(error), error))
  } catch (error: IOException) {
    Result.failure(ProfileLoadException("无法连接服务器，请检查网络或 API 地址", error))
  } catch (error: Exception) {
    Result.failure(ProfileLoadException("加载人员信息失败，请稍后重试", error))
  }

  private fun httpErrorMessage(error: HttpException): String {
    val payload = runCatching {
      error.response()?.errorBody()?.string()?.let { errorJson.decodeFromString<ApiErrorBody>(it) }
    }.getOrNull()
    val fallback = when (error.code()) {
      404 -> "接口路径不存在，请检查 API 地址"
      in 500..599 -> "服务器暂时不可用，请稍后重试"
      else -> "请求失败（状态码 ${error.code()}）"
    }
    return payload?.message?.takeIf { it.isNotBlank() } ?: fallback
  }
}

class ProfileLoadException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** 生产环境默认仓储：使用构建时注入的 API_BASE_URL。 */
object ProfileRepositoryProvider {
  fun create(): ProfileRepository =
    NetworkProfileRepository(ApiClient.create(BuildConfig.API_BASE_URL))
}
