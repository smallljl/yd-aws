package com.yd.githubprofiles.ui.profile_list

import com.yd.githubprofiles.data.repository.ProfileLoadException
import com.yd.githubprofiles.testutil.FakeProfileRepository
import com.yd.githubprofiles.testutil.MainDispatcherRule
import com.yd.githubprofiles.testutil.hubot
import com.yd.githubprofiles.testutil.octocat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ProfileListViewModelTest {
  @get:Rule
  val mainDispatcherRule = MainDispatcherRule()

  @Test
  fun `初始化加载成功更新列表并清除加载状态`() {
    val repository = FakeProfileRepository(Result.success(listOf(octocat, hubot)))
    val viewModel = ProfileListViewModel(repository)

    val state = viewModel.uiState.value
    assertEquals(1, repository.calls)
    assertFalse(state.loading)
    assertFalse(state.refreshing)
    assertNull(state.error)
    assertEquals(listOf(octocat, hubot), state.profiles)
  }

  @Test
  fun `初始化加载失败保留错误信息`() {
    val repository = FakeProfileRepository(Result.failure(ProfileLoadException("服务器暂时不可用，请稍后重试")))
    val viewModel = ProfileListViewModel(repository)

    val state = viewModel.uiState.value
    assertFalse(state.loading)
    assertEquals("服务器暂时不可用，请稍后重试", state.error)
    assertTrue(state.profiles.isEmpty())
  }

  @Test
  fun `失败后刷新成功会清除错误并更新列表`() {
    val repository = FakeProfileRepository(Result.failure(ProfileLoadException("网络异常")))
    val viewModel = ProfileListViewModel(repository)
    assertEquals("网络异常", viewModel.uiState.value.error)

    repository.result = Result.success(listOf(octocat))
    viewModel.refresh()

    val state = viewModel.uiState.value
    assertEquals(2, repository.calls)
    assertNull(state.error)
    assertFalse(state.refreshing)
    assertEquals(listOf(octocat), state.profiles)
  }

  @Test
  fun `失败后重试成功会恢复列表`() {
    val repository = FakeProfileRepository(Result.failure(ProfileLoadException("加载失败")))
    val viewModel = ProfileListViewModel(repository)

    repository.result = Result.success(listOf(hubot))
    viewModel.retry()

    val state = viewModel.uiState.value
    assertEquals(2, repository.calls)
    assertNull(state.error)
    assertFalse(state.loading)
    assertEquals(listOf(hubot), state.profiles)
  }

  @Test
  fun `查询关键词更新并驱动派生筛选结果`() {
    val repository = FakeProfileRepository(Result.success(listOf(octocat, hubot)))
    val viewModel = ProfileListViewModel(repository)

    viewModel.onQueryChange("机器人")

    val state = viewModel.uiState.value
    assertEquals("机器人", state.query)
    assertEquals(listOf(hubot), state.visibleProfiles)
    assertEquals(2, state.profiles.size)

    viewModel.onQueryChange("")
    assertEquals(listOf(octocat, hubot), viewModel.uiState.value.visibleProfiles)
  }

  @Test
  fun `刷新失败时保留已有列表并显示错误`() {
    val repository = FakeProfileRepository(Result.success(listOf(octocat)))
    val viewModel = ProfileListViewModel(repository)

    repository.result = Result.failure(ProfileLoadException("刷新超时"))
    viewModel.refresh()

    val state = viewModel.uiState.value
    assertEquals("刷新超时", state.error)
    assertEquals(listOf(octocat), state.profiles)
    assertFalse(state.refreshing)
  }
}
