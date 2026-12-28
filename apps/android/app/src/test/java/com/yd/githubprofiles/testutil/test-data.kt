package com.yd.githubprofiles.testutil

import com.yd.githubprofiles.data.model.Profile
import com.yd.githubprofiles.data.repository.ProfileRepository

fun sampleProfile(
  username: String = "octocat",
  name: String? = "The Octocat",
  tags: List<String> = listOf("核心", "开源"),
  note: String = "重点候选人",
  followers: Int = 15000,
) = Profile(
  username = username,
  githubId = 583231,
  avatarUrl = "https://avatars.githubusercontent.com/u/583231?v=4",
  htmlUrl = "https://github.com/$username",
  name = name,
  company = "@github",
  blog = "https://github.blog",
  location = "San Francisco",
  email = null,
  bio = "GitHub 吉祥物",
  twitterUsername = null,
  publicRepos = 8,
  followers = followers,
  following = 9,
  githubCreatedAt = "2011-01-25T18:44:36Z",
  note = note,
  tags = tags,
  addedAt = "2026-01-01T00:00:00.000Z",
  updatedAt = "2026-01-02T00:00:00.000Z",
)

val octocat = sampleProfile()

val hubot = sampleProfile(
  username = "hubot",
  name = "Hubot",
  tags = listOf("机器人"),
  note = "",
  followers = 3200,
)

class FakeProfileRepository(
  var result: Result<List<Profile>> = Result.success(emptyList()),
) : ProfileRepository {
  var calls = 0
    private set

  override suspend fun getProfiles(): Result<List<Profile>> {
    calls += 1
    return result
  }
}
