package com.yd.githubprofiles

import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.remember
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.yd.githubprofiles.data.repository.ProfileRepositoryProvider
import com.yd.githubprofiles.ui.profile_detail.ProfileDetailRoute
import com.yd.githubprofiles.ui.profile_list.ProfileListRoute
import com.yd.githubprofiles.ui.theme.YdGithubProfilesTheme

private const val ROUTE_LIST = "profile_list"
private const val ROUTE_DETAIL = "profile_detail/{username}"

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    val repository = ProfileRepositoryProvider.create()
    setContent {
      YdGithubProfilesTheme {
        val navController = rememberNavController()
        NavHost(navController = navController, startDestination = ROUTE_LIST) {
          composable(ROUTE_LIST) {
            ProfileListRoute(
              repository = repository,
              onProfileClick = { username ->
                navController.navigate("profile_detail/${Uri.encode(username)}")
              },
            )
          }
          composable(
            route = ROUTE_DETAIL,
            arguments = listOf(navArgument("username") { type = NavType.StringType }),
          ) { backStackEntry ->
            val username = backStackEntry.arguments?.getString("username").orEmpty()
            ProfileDetailRoute(
              repository = repository,
              username = username,
              onBack = { navController.popBackStack() },
            )
          }
        }
      }
    }
  }
}
