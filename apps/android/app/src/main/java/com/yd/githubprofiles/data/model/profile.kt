package com.yd.githubprofiles.data.model

import kotlinx.serialization.Serializable

/** 与 specs/contracts/api.md 中 Profile 对齐的客户端模型。 */
@Serializable
data class Profile(
  val username: String,
  val githubId: Long,
  val avatarUrl: String,
  val htmlUrl: String,
  val name: String? = null,
  val company: String? = null,
  val blog: String? = null,
  val location: String? = null,
  val email: String? = null,
  val bio: String? = null,
  val twitterUsername: String? = null,
  val publicRepos: Int = 0,
  val followers: Int = 0,
  val following: Int = 0,
  val githubCreatedAt: String = "",
  val note: String = "",
  val tags: List<String> = emptyList(),
  val addedAt: String = "",
  val updatedAt: String = "",
) {
  /** 列表页与详情页展示名：优先昵称，否则回退登录名。 */
  val displayName: String
    get() = name?.takeIf { it.isNotBlank() } ?: username
}

@Serializable
data class ProfilesResponse(val items: List<Profile>)

@Serializable
data class ProfileResponse(val profile: Profile)

@Serializable
data class ApiErrorBody(
  val error: String = "",
  val message: String = "",
)
