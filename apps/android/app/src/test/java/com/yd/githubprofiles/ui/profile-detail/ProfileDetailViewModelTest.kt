package com.yd.githubprofiles.ui.profile_detail

import com.yd.githubprofiles.data.repository.ProfileLoadException
import com.yd.githubprofiles.testutil.FakeProfileRepository
import com.yd.githubprofiles.testutil.MainDispatcherRule
import com.yd.githubprofiles.testutil.hubot
import com.yd.githubprofiles.testutil.octocat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ProfileDetailViewModelTest {
  @get:Rule
  val mainDispatcherRule = MainDispatcherRule()

  @Test
  fun `按用户名忽略大小写查找详情`() {
    val repository = FakeProfileRepository(Result.success(listOf(octocat, hubot)))
    val viewModel = ProfileDetailViewModel(repository, "OCTOCAT")

    val state = viewModel.uiState.value
    assertFalse(state.loading)
    assertNull(state.error)
    assertEquals(octocat, state.profile)
  }

  @Test
  fun `加载失败显示错误信息`() {
    val repository = FakeProfileRepository(Result.failure(ProfileLoadException("无法连接服务器")))
    val viewModel = ProfileDetailViewModel(repository, "octocat")

    val state = viewModel.uiState.value
    assertFalse(state.loading)
    assertEquals("无法连接服务器", state.error)
    assertNull(state.profile)
  }

  @Test
  fun `列表中不存在目标用户时提示未找到`() {
    val repository = FakeProfileRepository(Result.success(listOf(hubot)))
    val viewModel = ProfileDetailViewModel(repository, "octocat")

    val state = viewModel.uiState.value
    assertFalse(state.loading)
    assertEquals("未找到该人员信息，可能已被删除", state.error)
    assertNull(state.profile)
  }

  @Test
  fun `失败后重试成功展示详情`() {
    val repository = FakeProfileRepository(Result.failure(ProfileLoadException("加载失败")))
    val viewModel = ProfileDetailViewModel(repository, "hubot")

    repository.result = Result.success(listOf(hubot))
    viewModel.load()

    val state = viewModel.uiState.value
    assertNull(state.error)
    assertEquals(hubot, state.profile)
  }

  @Test
  fun `格式化 ISO 时间并兼容非法值`() {
    assertEquals("未知", formatIsoDate(""))
    assertEquals("invalid-time", formatIsoDate("invalid-time"))
    val formatted = formatIsoDate("2026-12-28T01:30:00Z")
    assertEquals(16, formatted.length)
    assertEquals("2026-12-28", formatted.substring(0, 10))
  }
}
