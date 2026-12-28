package com.yd.githubprofiles.data.repository

import com.yd.githubprofiles.data.model.Profile
import com.yd.githubprofiles.data.model.ProfilesResponse
import com.yd.githubprofiles.data.remote.ProfileApi
import java.io.IOException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

private class StubProfileApi(
  private val block: suspend () -> ProfilesResponse,
) : ProfileApi {
  override suspend fun getProfiles(): ProfilesResponse = block()
}

private fun httpException(code: Int, body: String): HttpException =
  HttpException(
    Response.error<Any>(code, body.toResponseBody("application/json".toMediaType())),
  )

class ProfileRepositoryTest {
  @Test
  fun `成功返回人员列表并映射契约字段`() = runTest {
    val offsetDateTime = "2026-01-02T00:00:00Z"
    val json = """
      {
        "items": [{
          "username": "Octocat",
          "githubId": 583231,
          "avatarUrl": "https://avatars.githubusercontent.com/u/583231?v=4",
          "htmlUrl": "https://github.com/octocat",
          "name": "The Octocat",
          "company": "@github",
          "blog": "https://github.blog",
          "location": "San Francisco",
          "email": null,
          "bio": "GitHub 吉祥物",
          "twitterUsername": null,
          "publicRepos": 8,
          "followers": 15000,
          "following": 9,
          "githubCreatedAt": "2011-01-25T18:44:36Z",
          "note": "重点候选人",
          "tags": ["核心", "开源"],
          "addedAt": "2026-01-01T00:00:00Z",
          "updatedAt": "$offsetDateTime",
          "unknownField": "ignored"
        }]
      }
    """.trimIndent()
    val parsed = Json { ignoreUnknownKeys = true }.decodeFromString<ProfilesResponse>(json)
    val repository = NetworkProfileRepository(StubProfileApi { parsed })

    val result = repository.getProfiles()

    assertTrue(result.isSuccess)
    val profile: Profile = result.getOrThrow().single()
    assertEquals("Octocat", profile.username)
    assertEquals("The Octocat", profile.displayName)
    assertEquals(listOf("核心", "开源"), profile.tags)
    assertEquals("重点候选人", profile.note)
    assertEquals(583231L, profile.githubId)
    assertEquals(15000, profile.followers)
    assertEquals("2026-01-02T00:00:00Z", profile.updatedAt)
  }

  @Test
  fun `HTTP 错误解析后端 message`() = runTest {
    val repository = NetworkProfileRepository(
      StubProfileApi { throw httpException(500, "{\"error\":\"INTERNAL_ERROR\",\"message\":\"数据库未配置，服务暂不可用\"}") },
    )

    val result = repository.getProfiles()

    assertTrue(result.isFailure)
    assertEquals("数据库未配置，服务暂不可用", result.exceptionOrNull()?.message)
    assertTrue(result.exceptionOrNull() is ProfileLoadException)
  }

  @Test
  fun `HTTP 错误无响应体时使用状态码回退文案`() = runTest {
    val notFound = NetworkProfileRepository(StubProfileApi { throw httpException(404, "") })
    assertEquals("接口路径不存在，请检查 API 地址", notFound.getProfiles().exceptionOrNull()?.message)

    val serverError = NetworkProfileRepository(StubProfileApi { throw httpException(503, "") })
    assertEquals("服务器暂时不可用，请稍后重试", serverError.getProfiles().exceptionOrNull()?.message)

    val other = NetworkProfileRepository(StubProfileApi { throw httpException(418, "") })
    assertEquals("请求失败（状态码 418）", other.getProfiles().exceptionOrNull()?.message)
  }

  @Test
  fun `网络异常转换为可读错误`() = runTest {
    val repository = NetworkProfileRepository(StubProfileApi { throw IOException("connection refused") })

    val result = repository.getProfiles()

    assertTrue(result.isFailure)
    assertEquals("无法连接服务器，请检查网络或 API 地址", result.exceptionOrNull()?.message)
  }

  @Test
  fun `其他异常转换为通用失败提示`() = runTest {
    val repository = NetworkProfileRepository(StubProfileApi { throw IllegalStateException("boom") })

    val result = repository.getProfiles()

    assertTrue(result.isFailure)
    assertEquals("加载人员信息失败，请稍后重试", result.exceptionOrNull()?.message)
  }
}
