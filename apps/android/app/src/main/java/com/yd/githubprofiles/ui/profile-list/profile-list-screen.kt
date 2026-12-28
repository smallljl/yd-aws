package com.yd.githubprofiles.ui.profile_list

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.compose.AsyncImage
import com.yd.githubprofiles.data.model.Profile
import com.yd.githubprofiles.data.repository.ProfileRepository

@Composable
fun ProfileListRoute(
  repository: ProfileRepository,
  onProfileClick: (String) -> Unit,
  viewModel: ProfileListViewModel = viewModel(factory = ProfileListViewModel.factory(repository)),
) {
  val state by viewModel.uiState.collectAsStateWithLifecycle()
  ProfileListScreen(
    state = state,
    onQueryChange = viewModel::onQueryChange,
    onRefresh = viewModel::refresh,
    onRetry = viewModel::retry,
    onProfileClick = onProfileClick,
  )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileListScreen(
  state: ProfileListUiState,
  onQueryChange: (String) -> Unit,
  onRefresh: () -> Unit,
  onRetry: () -> Unit,
  onProfileClick: (String) -> Unit,
) {
  Column(
    modifier = Modifier
      .fillMaxSize()
      .padding(horizontal = 16.dp),
  ) {
    Spacer(Modifier.height(16.dp))
    Text(
      text = "GitHub 人员",
      style = MaterialTheme.typography.headlineMedium,
      color = MaterialTheme.colorScheme.onBackground,
    )
    Text(
      text = "已加入系统的人员信息",
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Spacer(Modifier.height(12.dp))
    OutlinedTextField(
      value = state.query,
      onValueChange = onQueryChange,
      modifier = Modifier.fillMaxWidth(),
      singleLine = true,
      shape = RoundedCornerShape(14.dp),
      placeholder = { Text("按用户名、昵称或标签筛选") },
      leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = "搜索") },
      trailingIcon = {
        if (state.query.isNotEmpty()) {
          IconButton(onClick = { onQueryChange("") }) {
            Icon(Icons.Outlined.Close, contentDescription = "清空筛选")
          }
        }
      },
      colors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = MaterialTheme.colorScheme.primary,
        unfocusedBorderColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.4f),
      ),
    )
    Spacer(Modifier.height(12.dp))

    when {
      state.loading -> CenterBox { LoadingBlock() }
      state.error != null && state.profiles.isEmpty() -> CenterBox {
        ErrorBlock(message = state.error, onRetry = onRetry)
      }
      state.profiles.isEmpty() -> CenterBox {
        TextButton(onClick = onRefresh) {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("还没有人员信息", style = MaterialTheme.typography.titleMedium)
            Text(
              "请在网页端添加 GitHub 用户后下拉刷新",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
          }
        }
      }
      else -> PullToRefreshBox(
        isRefreshing = state.refreshing,
        onRefresh = onRefresh,
        modifier = Modifier.fillMaxSize(),
      ) {
        LazyColumn(
          modifier = Modifier.fillMaxSize(),
          contentPadding = PaddingValues(bottom = 24.dp),
          verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          if (state.error != null) {
            item(key = "error-banner") {
              ErrorBanner(message = state.error, onRetry = onRetry)
            }
          }
          if (state.visibleProfiles.isEmpty()) {
            item(key = "empty-filter") {
              Text(
                text = "没有匹配“${state.query.trim()}”的人员",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(vertical = 24.dp),
              )
            }
          }
          items(state.visibleProfiles, key = { it.username }) { profile ->
            ProfileCard(profile = profile, onClick = { onProfileClick(profile.username) })
          }
        }
      }
    }
  }
}

@Composable
private fun CenterBox(content: @Composable () -> Unit) {
  Box(
    modifier = Modifier.fillMaxSize(),
    contentAlignment = Alignment.Center,
  ) { content() }
}

@Composable
private fun LoadingBlock() {
  Column(horizontalAlignment = Alignment.CenterHorizontally) {
    CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
    Spacer(Modifier.height(12.dp))
    Text(
      "正在加载人员信息…",
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
  }
}

@Composable
private fun ErrorBlock(message: String, onRetry: () -> Unit) {
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier = Modifier.padding(horizontal = 16.dp),
  ) {
    Text(
      "加载失败",
      style = MaterialTheme.typography.titleMedium,
      color = MaterialTheme.colorScheme.error,
    )
    Spacer(Modifier.height(6.dp))
    Text(
      message,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Spacer(Modifier.height(12.dp))
    Button(onClick = onRetry) {
      Icon(Icons.Outlined.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
      Spacer(Modifier.width(6.dp))
      Text("重试")
    }
  }
}

@Composable
private fun ErrorBanner(message: String, onRetry: () -> Unit) {
  Surface(
    color = MaterialTheme.colorScheme.error.copy(alpha = 0.12f),
    shape = RoundedCornerShape(14.dp),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Text(
        text = message,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.error,
        modifier = Modifier.weight(1f),
      )
      TextButton(onClick = onRetry) { Text("重试") }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProfileCard(profile: Profile, onClick: () -> Unit) {
  Card(
    onClick = onClick,
    shape = RoundedCornerShape(20.dp),
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    modifier = Modifier.fillMaxWidth(),
  ) {
    Column(modifier = Modifier.padding(16.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        AsyncImage(
          model = profile.avatarUrl,
          contentDescription = "${profile.displayName} 的头像",
          contentScale = ContentScale.Crop,
          modifier = Modifier
            .size(52.dp)
            .clip(CircleShape),
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
          Text(
            text = profile.displayName,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
          Text(
            text = "@${profile.username}",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
      if (!profile.bio.isNullOrBlank()) {
        Spacer(Modifier.height(10.dp))
        Text(
          text = profile.bio,
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
      }
      if (profile.tags.isNotEmpty()) {
        Spacer(Modifier.height(10.dp))
        FlowRow(
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          profile.tags.forEach { tag -> TagChip(tag) }
        }
      }
      if (profile.note.isNotBlank()) {
        Spacer(Modifier.height(10.dp))
        Text(
          text = "备注：${profile.note}",
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
      }
      Spacer(Modifier.height(10.dp))
      Text(
        text = "仓库 ${profile.publicRepos} · 粉丝 ${profile.followers} · 关注 ${profile.following}",
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontWeight = FontWeight.Medium,
      )
    }
  }
}

@Composable
fun TagChip(text: String) {
  Surface(
    color = MaterialTheme.colorScheme.primary.copy(alpha = 0.16f),
    shape = RoundedCornerShape(999.dp),
  ) {
    Text(
      text = text,
      style = MaterialTheme.typography.labelMedium,
      color = MaterialTheme.colorScheme.primary,
      modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
    )
  }
}
