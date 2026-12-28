package com.yd.githubprofiles.ui.profile_list

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.yd.githubprofiles.data.model.Profile
import com.yd.githubprofiles.data.repository.ProfileRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ProfileListUiState(
  val loading: Boolean = false,
  val refreshing: Boolean = false,
  val error: String? = null,
  val query: String = "",
  val profiles: List<Profile> = emptyList(),
) {
  /** 按 username / name / tags 本地筛选（大小写不敏感），派生计算不单独存状态。 */
  val visibleProfiles: List<Profile>
    get() {
      val keyword = query.trim().lowercase()
      if (keyword.isEmpty()) return profiles
      return profiles.filter { profile ->
        profile.username.lowercase().contains(keyword) ||
          profile.name?.lowercase()?.contains(keyword) == true ||
          profile.tags.any { it.lowercase().contains(keyword) }
      }
    }
}

class ProfileListViewModel(private val repository: ProfileRepository) : ViewModel() {
  private val _uiState = MutableStateFlow(ProfileListUiState(loading = true))
  val uiState: StateFlow<ProfileListUiState> = _uiState.asStateFlow()
  private var loadJob: Job? = null

  init {
    load(showFullLoading = true)
  }

  fun onQueryChange(value: String) {
    _uiState.update { it.copy(query = value) }
  }

  fun refresh() = load(showFullLoading = false)

  fun retry() = load(showFullLoading = true)

  private fun load(showFullLoading: Boolean) {
    loadJob?.cancel()
    loadJob = viewModelScope.launch {
      _uiState.update {
        it.copy(loading = showFullLoading, refreshing = !showFullLoading, error = null)
      }
      repository.getProfiles().fold(
        onSuccess = { list ->
          _uiState.update {
            it.copy(loading = false, refreshing = false, error = null, profiles = list)
          }
        },
        onFailure = { failure ->
          _uiState.update {
            it.copy(
              loading = false,
              refreshing = false,
              error = failure.message?.takeIf { message -> message.isNotBlank() }
                ?: "加载人员信息失败，请稍后重试",
            )
          }
        },
      )
    }
  }

  companion object {
    fun factory(repository: ProfileRepository): ViewModelProvider.Factory = viewModelFactory {
      initializer { ProfileListViewModel(repository) }
    }
  }
}
