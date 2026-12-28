package com.yd.githubprofiles.ui.profile_list

import com.yd.githubprofiles.testutil.hubot
import com.yd.githubprofiles.testutil.octocat
import org.junit.Assert.assertEquals
import org.junit.Test

class ProfileListUiStateTest {
  private val state = ProfileListUiState(profiles = listOf(octocat, hubot))

  @Test
  fun `空查询返回全部人员`() {
    assertEquals(listOf(octocat, hubot), state.copy(query = "   ").visibleProfiles)
  }

  @Test
  fun `按用户名筛选忽略大小写`() {
    assertEquals(listOf(octocat), state.copy(query = "OCTO").visibleProfiles)
  }

  @Test
  fun `按昵称筛选`() {
    assertEquals(listOf(hubot), state.copy(query = "hubot").visibleProfiles)
    assertEquals(listOf(octocat), state.copy(query = "octocat").visibleProfiles)
  }

  @Test
  fun `按标签筛选`() {
    assertEquals(listOf(octocat), state.copy(query = "核心").visibleProfiles)
    assertEquals(listOf(hubot), state.copy(query = "机器人").visibleProfiles)
  }

  @Test
  fun `无匹配时返回空列表但保留原始数据`() {
    val filtered = state.copy(query = "不存在的人")
    assertEquals(emptyList<Any>(), filtered.visibleProfiles)
    assertEquals(2, filtered.profiles.size)
  }
}
