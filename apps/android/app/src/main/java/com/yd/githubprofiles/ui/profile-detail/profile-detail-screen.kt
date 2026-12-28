package com.yd.githubprofiles.ui.profile_detail

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import coil.compose.AsyncImage
import com.yd.githubprofiles.data.model.Profile
import com.yd.githubprofiles.data.repository.ProfileRepository
import com.yd.githubprofiles.ui.profile_list.TagChip
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class ProfileDetailUiState(
  val loading: Boolean = true,
  val error: String? = null,
  val profile: Profile? = null,
)

class ProfileDetailViewModel(
  private val repository: ProfileRepository,
  private val username: String,
) : ViewModel() {
  private val _uiState = MutableStateFlow(ProfileDetailUiState())
  val uiState: StateFlow<ProfileDetailUiState> = _uiState.asStateFlow()

  init {
    load()
  }

  fun load() {
    _uiState.value = ProfileDetailUiState(loading = true)
    viewModelScope.launch {
      repository.getProfiles().fold(
        onSuccess = { list ->
          val found = list.firstOrNull { it.username.equals(username, ignoreCase = true) }
          _uiState.value = if (found != null) {
            ProfileDetailUiState(loading = false, profile = found)
          } else {
            ProfileDetailUiState(loading = false, error = "未找到该人员信息，可能已被删除")
          }
        },
        onFailure = { failure ->
          _uiState.value = ProfileDetailUiState(
            loading = false,
            error = failure.message?.takeIf { it.isNotBlank() } ?: "加载人员详情失败",
          )
        },
      )
    }
  }

  companion object {
    fun factory(repository: ProfileRepository, username: String): ViewModelProvider.Factory =
      viewModelFactory {
        initializer { ProfileDetailViewModel(repository, username) }
      }
  }
}

@Composable
fun ProfileDetailRoute(
  repository: ProfileRepository,
  username: String,
  onBack: () -> Unit,
  viewModel: ProfileDetailViewModel = viewModel(
    key = "detail-$username",
    factory = ProfileDetailViewModel.factory(repository, username),
  ),
) {
  val state by viewModel.uiState.collectAsStateWithLifecycle()
  ProfileDetailScreen(state = state, onBack = onBack, onRetry = viewModel::load)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileDetailScreen(
  state: ProfileDetailUiState,
  onBack: () -> Unit,
  onRetry: () -> Unit,
) {
  val context = LocalContext.current
  Scaffold(
    containerColor = MaterialTheme.colorScheme.background,
    topBar = {
      TopAppBar(
        title = { Text("人员详情", style = MaterialTheme.typography.titleLarge) },
        colors = TopAppBarDefaults.topAppBarColors(
          containerColor = MaterialTheme.colorScheme.background,
          titleContentColor = MaterialTheme.colorScheme.onBackground,
        ),
        navigationIcon = {
          IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "返回")
          }
        },
      )
    },
  ) { padding ->
    Box(
      modifier = Modifier
        .fillMaxSize()
        .padding(padding),
    ) {
      when {
        state.loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
          CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
        }
        state.error != null || state.profile == null -> Column(
          modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.Center,
        ) {
          Text(
            text = state.error ?: "未找到该人员信息",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.error,
            textAlign = TextAlign.Center,
          )
          Spacer(Modifier.height(12.dp))
          Button(onClick = onRetry) {
            Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text("重试")
          }
        }
        else -> ProfileDetailContent(
          profile = state.profile,
          onOpenGithub = {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(state.profile.htmlUrl))
            context.startActivity(intent)
          },
        )
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProfileDetailContent(profile: Profile, onOpenGithub: () -> Unit) {
  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = 16.dp, vertical = 8.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    AsyncImage(
      model = profile.avatarUrl,
      contentDescription = "${profile.displayName} 的头像",
      contentScale = ContentScale.Crop,
      modifier = Modifier
        .size(96.dp)
        .clip(CircleShape),
    )
    Spacer(Modifier.height(12.dp))
    Text(
      text = profile.displayName,
      style = MaterialTheme.typography.titleLarge,
      color = MaterialTheme.colorScheme.onBackground,
    )
    Text(
      text = "@${profile.username}",
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    if (!profile.bio.isNullOrBlank()) {
      Spacer(Modifier.height(10.dp))
      Text(
        text = profile.bio,
        style = MaterialTheme.typography.bodyLarge,
        color = MaterialTheme.colorScheme.onBackground,
        textAlign = TextAlign.Center,
      )
    }
    if (profile.tags.isNotEmpty()) {
      Spacer(Modifier.height(12.dp))
      FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        profile.tags.forEach { tag -> TagChip(tag) }
      }
    }
    Spacer(Modifier.height(16.dp))
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      StatCard("公开仓库", profile.publicRepos, Modifier.weight(1f))
      StatCard("粉丝", profile.followers, Modifier.weight(1f))
      StatCard("关注", profile.following, Modifier.weight(1f))
    }
    Spacer(Modifier.height(16.dp))
    Card(
      shape = RoundedCornerShape(20.dp),
      colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
      modifier = Modifier.fillMaxWidth(),
    ) {
      Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        InfoRow(label = "公司", value = profile.company)
        InfoRow(label = "地区", value = profile.location)
        InfoRow(label = "博客", value = profile.blog)
        InfoRow(label = "公开邮箱", value = profile.email)
        InfoRow(label = "Twitter", value = profile.twitterUsername?.let { "@$it" })
        InfoRow(label = "备注", value = profile.note.ifBlank { null })
        InfoRow(label = "GitHub 注册", value = formatIsoDate(profile.githubCreatedAt))
        InfoRow(label = "加入系统", value = formatIsoDate(profile.addedAt))
        InfoRow(label = "最近更新", value = formatIsoDate(profile.updatedAt))
      }
    }
    Spacer(Modifier.height(16.dp))
    Button(
      onClick = onOpenGithub,
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(14.dp),
    ) {
      Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
      Spacer(Modifier.width(8.dp))
      Text("打开 GitHub", fontWeight = FontWeight.SemiBold)
    }
    Spacer(Modifier.height(24.dp))
  }
}

@Composable
private fun StatCard(label: String, value: Int, modifier: Modifier = Modifier) {
  Card(
    shape = RoundedCornerShape(16.dp),
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    modifier = modifier,
  ) {
    Column(
      modifier = Modifier
        .fillMaxWidth()
        .padding(vertical = 12.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      Text(
        text = value.toString(),
        style = MaterialTheme.typography.titleLarge,
        color = MaterialTheme.colorScheme.primary,
      )
      Text(
        text = label,
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
  }
}

@Composable
private fun InfoRow(label: String, value: String?) {
  Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
    Text(
      text = label,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.width(88.dp),
    )
    Text(
      text = value?.takeIf { it.isNotBlank() } ?: "未提供",
      style = MaterialTheme.typography.bodyMedium,
      color = if (value.isNullOrBlank()) {
        MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
      } else {
        MaterialTheme.colorScheme.onSurface
      },
      modifier = Modifier.weight(1f),
    )
  }
}

/** 把 ISO 8601 时间格式化为本地 yyyy-MM-dd HH:mm，解析失败时原样返回。 */
internal fun formatIsoDate(iso: String): String {
  if (iso.isBlank()) return "未知"
  return runCatching {
    val instant = OffsetDateTime.parse(iso).toInstant()
    DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
      .withZone(ZoneId.systemDefault())
      .format(instant)
  }.getOrDefault(iso)
}
